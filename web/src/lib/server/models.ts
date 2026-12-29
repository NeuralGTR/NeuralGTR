import { isLocalModel } from "@/lib/models/local-label";
import "server-only";

import { LOADING_WAIT_MS, isLoadingModel, isResearchModel, routeTable, shouldFallback, smallestContext } from "@/lib/models/model-servers";

import { effortLevels } from "@/lib/models/model-strengths";
import { isExternalModel, type ProviderInfo } from "@/lib/models/providers";

import { MODEL_API_KEY, MODEL_API_URL, MODEL_SERVERS, RESEARCH_MODELS } from "./config";
import { externalContext, externalModels, notConnected, providerChat, resolveExternal } from "./providers";
import { recordCall, timed } from "./health";
import { budgetRefusal, requestEnded, requestStarted } from "./hosting-budget";
import { hasReasoning, withoutReasoning } from "./providers/kept-reasoning";
import { takesVideo, type ChatBody, type OpenAIMessage } from "./providers/shared";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

interface UpstreamModel {
  id: string;
  context_length?: number;
  meta?: { n_ctx?: number; n_ctx_train?: number };
  architecture?: { input_modalities?: string[] };
  /** Another NeuralGTR service's content setting applies to its chats (app/api/hosted/v1/models). */
  filtered?: boolean;
}

export interface ServedModel {
  id: string;
  context_length?: number;
  vision: boolean;
  /** The server watches videos with it (docs/product/web.md#video). */
  video: boolean;
  /** A research model (tiny, for experiments): the picker keeps it apart and never chooses it. */
  research: boolean;
  /** The server that hosts it applies a content setting to its chats (a NeuralGTR service, app/api/hosted). */
  filtered?: boolean;
  /** Set on the user's own external models (docs/product/providers.md). */
  provider?: ProviderInfo;
}

/** Servers of each model id in order of preference, and its context (refreshed by every `listModels`). */
let routes = new Map<string, string[]>();
const contexts = new Map<string, number>();
/** Our models some server watches videos with (refreshed by every `listModels`). */
const videoModels = new Set<string>();

const authHeaders = (): Record<string, string> => (MODEL_API_KEY ? { Authorization: `Bearer ${MODEL_API_KEY}` } : {});

/**
 * The models of every reachable model server, normalized: `neuralgtr serve` reports
 * `context_length`, llama.cpp reports `meta.n_ctx` and `architecture.input_modalities`.
 * Servers with declared models (`url#id`, `url#id@context`, `+vision`, `+video`) are not asked. An id served by
 * several servers is listed once with the smallest context among them (any of them may take
 * a request) and vision (video) if one of them reads images (watches videos).
 */
export async function listModels(): Promise<{ models: ServedModel[]; down: string[] }> {
  const [own, external] = await Promise.all([ownModels(), externalModels()]);
  return {
    models: [...own.models, ...external.models.map((m) => ({ ...m, video: !!m.video, research: false }))],
    down: [...own.down, ...external.down],
  };
}

async function ownModels(): Promise<{ models: ServedModel[]; down: string[] }> {
  const results = await Promise.all(
    MODEL_SERVERS.map(async ({ url, models, contexts, vision, video }) => {
      if (models)
        return {
          url,
          data: models.map(
            (id): UpstreamModel => {
              const input = [...(vision?.includes(id) ? ["image"] : []), ...(video?.includes(id) ? ["video"] : [])];
              return { id, context_length: contexts?.[id], ...(input.length ? { architecture: { input_modalities: input } } : {}) };
            },
          ),
        };
      try {
        // Asking a server that scales to zero wakes it, so it counts toward the hosting budget like a chat does.
        requestStarted(url, Date.now());
        const res = await timed("model", url, () =>
          fetch(`${url}/v1/models`, {
            cache: "no-store",
            headers: authHeaders(),
            signal: AbortSignal.timeout(3000),
          }),
        );
        if (!res.ok) throw new Error(String(res.status));
        return { url, data: ((await res.json()) as { data?: UpstreamModel[] }).data ?? [] };
      } catch {
        return { url, data: null };
      }
    }),
  );
  const byId = new Map<string, ServedModel>();
  contexts.clear();
  videoModels.clear();
  for (const { data } of results) {
    for (const m of data ?? []) {
      const research = isResearchModel(m.id, RESEARCH_MODELS);
      const seen = byId.get(m.id) ?? { id: m.id, vision: false, video: false, research };
      // n_ctx is what the server was started with; n_ctx_train only when it reports nothing else.
      const context_length = smallestContext([seen.context_length, m.context_length ?? m.meta?.n_ctx ?? m.meta?.n_ctx_train]);
      if (context_length) {
        seen.context_length = context_length;
        contexts.set(m.id, context_length);
      }
      seen.vision ||= m.architecture?.input_modalities?.includes("image") ?? false;
      seen.video ||= m.architecture?.input_modalities?.includes("video") ?? false;
      if (seen.video) videoModels.add(m.id);
      if (m.filtered === true) seen.filtered = true;
      byId.set(m.id, seen);
    }
  }
  routes = routeTable(results.map(({ url, data }) => ({ url, ids: data?.map((m) => m.id) ?? null })));
  return { models: [...byId.values()], down: results.filter((r) => !r.data).map((r) => r.url) };
}

/** Base URLs of the servers that serve `model`, first choice first. */
export async function modelServers(model: string | undefined): Promise<string[]> {
  if (!model) return [MODEL_API_URL];
  if (!routes.has(model)) await listModels();
  return routes.get(model) ?? [MODEL_API_URL];
}

/** The context window of `model` in tokens, if its server reports one. */
export async function modelContext(model: string): Promise<number | undefined> {
  if (isExternalModel(model)) return externalContext(model);
  if (!routes.has(model)) await listModels();
  return contexts.get(model);
}

/**
 * POST /v1/chat/completions for `body.model`: its first server, then the next one serving
 * the same id when a server is unreachable, overloaded or out of credits (`shouldFallback`).
 * The last server is waited for while it loads its model (a GPU waking from zero), up to
 * `LOADING_WAIT_MS`, so the first chat after a quiet spell is slow instead of failing.
 */
export async function chatCompletions(body: { model?: string; [key: string]: unknown }, signal: AbortSignal): Promise<Response> {
  // Video goes only to a model one of our servers watches videos with, or to a connection that takes `video_url`
  // parts: the page offers it only for those, but a direct request, a stale tab or a model switch mid-chat must
  // not reach a server or provider that can't.
  if (hasVideo(body.messages)) {
    if (isExternalModel(body.model)) {
      const ext = resolveExternal(body.model);
      if (ext && !takesVideo(ext.conn.kind)) return noVideo();
    } else {
      if (!routes.has(body.model ?? "")) await listModels();
      if (!videoModels.has(body.model ?? "")) return noVideo();
    }
  }
  // The user's own provider (`ext:` ids): their connection of this request, never our servers.
  if (isExternalModel(body.model)) {
    const ext = resolveExternal(body.model);
    return ext ? providerChat(ext.conn, ext.model, { ...(body as ChatBody), model: ext.model }, signal) : notConnected();
  }
  const servers = await modelServers(body.model);
  const refused = await budgetRefusal(servers);
  if (refused) return refused;
  // Options meant for external providers stay out of our own servers' requests. Effort goes through only
  // at a level this model's template takes: llama-server answers any other with a 400 (Qwen3.8 has no "high").
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { provider_options, reasoning_effort, ...own } = body;
  const effort = typeof reasoning_effort === "string" && effortLevels({ id: String(body.model) }).includes(reasoning_effort);
  const request = effort ? { ...own, reasoning_effort } : own;
  let payload = JSON.stringify(request);
  // Reasoning sent back with a tool step (lib/agent/loop.ts): a chat template that can't place it fails the request.
  const messages = Array.isArray(body.messages) ? (body.messages as OpenAIMessage[]) : [];
  let reasoning = hasReasoning(messages);
  let failure: unknown;
  for (const [i, url] of servers.entries()) {
    const last = i === servers.length - 1;
    // Time to the server's answer (headers, for a stream), waits for a waking GPU included.
    const start = performance.now();
    const startedAt = Date.now();
    requestStarted(url, startedAt);
    try {
      const post = () =>
        fetch(`${url}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: payload,
          signal,
        });
      let res = await post();
      if (reasoning && (res.status === 400 || res.status === 500)) {
        await res.body?.cancel();
        payload = JSON.stringify({ ...request, messages: withoutReasoning(messages) });
        reasoning = false;
        res = await post();
      }
      const until = Date.now() + LOADING_WAIT_MS;
      while (last && res.status === 503 && Date.now() < until) {
        if (!isLoadingModel(res.status, await res.clone().text())) break;
        await res.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, 5000));
        signal.throwIfAborted();
        res = await post();
      }
      recordCall("model", { ms: performance.now() - start, status: res.status, url });
      if (last || !shouldFallback(res.status)) return onEnd(res, () => requestEnded(url, startedAt, Date.now()));
      await res.body?.cancel();
      requestEnded(url, startedAt, Date.now());
    } catch (e) {
      requestEnded(url, startedAt, Date.now());
      if (!signal.aborted) recordCall("model", { ms: performance.now() - start, status: null, error: e, url });
      if (signal.aborted || last) throw e;
      failure = e;
    }
  }
  throw failure;
}

/** `res` with its body passed through unchanged, calling `end` once when the body is read to its end, fails or is cancelled. */
function onEnd(res: Response, end: () => void): Response {
  if (!res.body) {
    end();
    return res;
  }
  let ended = false;
  const once = () => {
    if (ended) return;
    ended = true;
    end();
  };
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          once();
          controller.close();
        } else controller.enqueue(value);
      } catch (e) {
        once();
        controller.error(e);
      }
    },
    cancel(reason) {
      once();
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** Whether any message carries a video part (OpenAI-style `video_url`, as llama-server takes it). */
function hasVideo(messages: unknown): boolean {
  return (
    Array.isArray(messages) &&
    messages.some((m) => Array.isArray((m as { content?: unknown })?.content) && ((m as { content: unknown[] }).content).some((p) => (p as { type?: unknown })?.type === "video_url"))
  );
}

const noVideo = () => Response.json({ error: errorText("models.noVideo") }, { status: 400 });

/** One short, non-streamed model call; returns the reply text ("" on an empty reply). */
export async function askModel(
  model: string,
  prompt: string,
  signal: AbortSignal,
  opts: { maxTokens?: number; temperature?: number; responseFormat?: unknown } = {},
): Promise<string> {
  const body = {
    model,
    messages: [{ role: "user", content: prompt }],
    temperature: opts.temperature ?? 0,
    // External models may reason before they answer (and the user's key pays): a roomier cap.
    max_tokens: isExternalModel(model) ? Math.max(2048, opts.maxTokens ?? 80) : (opts.maxTokens ?? 80),
    stream: false,
    // Helper calls (titles, memory, search plans) never think: reasoning would eat their small budgets.
    // The chat itself sends the user's Think toggle (lib/chat/api-client.ts).
    chat_template_kwargs: { enable_thinking: false },
    // One-off questions are never asked again: a local model needn't keep them.
    ...(isLocalModel(model) ? { store: false } : {}),
  };
  const ask = async (b: Record<string, unknown>) => {
    let res = await chatCompletions(opts.responseFormat ? { ...b, response_format: opts.responseFormat } : b, signal);
    // A server without structured output may reject `response_format`: ask again without it.
    if (opts.responseFormat && !res.ok && res.status < 500) {
      await res.body?.cancel();
      res = await chatCompletions(b, signal);
    }
    if (!res.ok) throw new Error(`model call failed: ${res.status}`);
    const json = (await res.json()) as { choices?: { message?: { content?: string | null }; finish_reason?: string }[] };
    return { text: json.choices?.[0]?.message?.content ?? "", cut: json.choices?.[0]?.finish_reason === "length" };
  };
  const first = await ask(body);
  if (first.text.trim() || !first.cut) return first.text;
  // Some reasoning models think whatever `enable_thinking` says (gpt-oss) and spend the whole small budget
  // before answering, leaving nothing. Once more, with room to think and at the model's lowest effort where
  // its template takes one (sent without `enable_thinking`, which Qwen's templates refuse alongside an effort).
  const [lowest] = isExternalModel(model) ? [] : effortLevels({ id: model });
  const { chat_template_kwargs: _kwargs, ...plain } = body;
  void _kwargs;
  const again = await ask({ ...(lowest ? { ...plain, reasoning_effort: lowest } : body), max_tokens: body.max_tokens + 2048 });
  return again.text;
}

/**
 * Wakes the first server of `model` if it scales to zero (voice mode opening, the user starting
 * to speak): any request starts a sleeping Modal GPU, and the model then loads while the user is
 * still talking. Never waits for the answer; does nothing for the user's own providers.
 */
export async function wakeModel(model: string): Promise<void> {
  if (!model || isExternalModel(model)) return;
  const [url] = await modelServers(model);
  if (!url || (await budgetRefusal([url]))) return;
  requestStarted(url, Date.now());
  void fetch(`${url}/health`, { headers: authHeaders(), cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => {});
}
