import "server-only";

import { LOADING_WAIT_MS, isExperimentalModel, isLoadingModel, isResearchModel, routeTable, shouldFallback, smallestContext } from "@/lib/models/model-servers";

import { isExternalModel, type ProviderInfo } from "@/lib/models/providers";

import { MODEL_API_KEY, MODEL_API_URL, MODEL_SERVERS, RESEARCH_MODELS } from "./config";
import { externalContext, externalModels, notConnected, providerChat, resolveExternal } from "./providers";
import { recordCall, timed } from "./health";
import type { ChatBody } from "./providers/shared";

interface UpstreamModel {
  id: string;
  context_length?: number;
  meta?: { n_ctx?: number; n_ctx_train?: number };
  architecture?: { input_modalities?: string[] };
}

export interface ServedModel {
  id: string;
  context_length?: number;
  vision: boolean;
  /** A research model (tiny, for experiments): the picker keeps it apart and never chooses it. */
  research: boolean;
  /** An open model we serve without fine-tuning it (not a `gtr-*` id): the picker warns and never chooses it. */
  experimental: boolean;
  /** Set on the user's own external models (docs/product/providers.md). */
  provider?: ProviderInfo;
}

/** Servers of each model id in order of preference, and its context (refreshed by every `listModels`). */
let routes = new Map<string, string[]>();
const contexts = new Map<string, number>();

const authHeaders = (): Record<string, string> => (MODEL_API_KEY ? { Authorization: `Bearer ${MODEL_API_KEY}` } : {});

/**
 * The models of every reachable model server, normalized: `neuralgtr serve` reports
 * `context_length`, llama.cpp reports `meta.n_ctx` and `architecture.input_modalities`.
 * Servers with declared models (`url#id`, `url#id@context`) are not asked. An id served by
 * several servers is listed once with the smallest context among them (any of them may take
 * a request) and vision if one of them reads images.
 */
export async function listModels(): Promise<{ models: ServedModel[]; down: string[] }> {
  const [own, external] = await Promise.all([ownModels(), externalModels()]);
  return {
    models: [...own.models, ...external.models.map((m) => ({ ...m, research: false, experimental: false }))],
    down: [...own.down, ...external.down],
  };
}

async function ownModels(): Promise<{ models: ServedModel[]; down: string[] }> {
  const results = await Promise.all(
    MODEL_SERVERS.map(async ({ url, models, contexts }) => {
      if (models) return { url, data: models.map((id): UpstreamModel => ({ id, context_length: contexts?.[id] })) };
      try {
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
  for (const { data } of results) {
    for (const m of data ?? []) {
      const research = isResearchModel(m.id, RESEARCH_MODELS);
      const seen = byId.get(m.id) ?? { id: m.id, vision: false, research, experimental: isExperimentalModel(m.id, research) };
      // n_ctx is what the server was started with; n_ctx_train only when it reports nothing else.
      const context_length = smallestContext([seen.context_length, m.context_length ?? m.meta?.n_ctx ?? m.meta?.n_ctx_train]);
      if (context_length) {
        seen.context_length = context_length;
        contexts.set(m.id, context_length);
      }
      seen.vision ||= m.architecture?.input_modalities?.includes("image") ?? false;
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
  // The user's own provider (`ext:` ids): their connection of this request, never our servers.
  if (isExternalModel(body.model)) {
    const ext = resolveExternal(body.model);
    return ext ? providerChat(ext.conn, ext.model, { ...(body as ChatBody), model: ext.model }, signal) : notConnected();
  }
  const servers = await modelServers(body.model);
  // Options meant for external providers stay out of our own servers' requests.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { provider_options, reasoning_effort, ...own } = body;
  const payload = JSON.stringify(own);
  let failure: unknown;
  for (const [i, url] of servers.entries()) {
    const last = i === servers.length - 1;
    // Time to the server's answer (headers, for a stream), waits for a waking GPU included.
    const start = performance.now();
    try {
      const post = () =>
        fetch(`${url}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: payload,
          signal,
        });
      let res = await post();
      const until = Date.now() + LOADING_WAIT_MS;
      while (last && res.status === 503 && Date.now() < until) {
        if (!isLoadingModel(res.status, await res.clone().text())) break;
        await res.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, 5000));
        signal.throwIfAborted();
        res = await post();
      }
      recordCall("model", { ms: performance.now() - start, status: res.status, url });
      if (last || !shouldFallback(res.status)) return res;
      await res.body?.cancel();
    } catch (e) {
      if (!signal.aborted) recordCall("model", { ms: performance.now() - start, status: null, error: e, url });
      if (signal.aborted || last) throw e;
      failure = e;
    }
  }
  throw failure;
}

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
  };
  let res = await chatCompletions(opts.responseFormat ? { ...body, response_format: opts.responseFormat } : body, signal);
  // A server without structured output may reject `response_format`: ask again without it.
  if (opts.responseFormat && !res.ok && res.status < 500) {
    await res.body?.cancel();
    res = await chatCompletions(body, signal);
  }
  if (!res.ok) throw new Error(`model call failed: ${res.status}`);
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return json.choices?.[0]?.message?.content ?? "";
}

/**
 * Wakes the first server of `model` if it scales to zero (voice mode opening, the user starting
 * to speak): any request starts a sleeping Modal GPU, and the model then loads while the user is
 * still talking. Never waits for the answer; does nothing for the user's own providers.
 */
export async function wakeModel(model: string): Promise<void> {
  if (!model || isExternalModel(model)) return;
  const [url] = await modelServers(model);
  if (!url) return;
  void fetch(`${url}/health`, { headers: authHeaders(), cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => {});
}
