import { toolOff } from "@/lib/managed-policy";
import type { ModelPricing } from "@/lib/models/catalog";
import type { ContentPart } from "@/lib/chat/attachments";
import { errorText } from "@/lib/chat/api-errors";
import { ConnectionLost, newProgress, readReply, StreamCut, type ReplyProgress, type StreamHandlers } from "@/lib/chat/sse";
import { RUN_PYTHON_TOOL } from "@/lib/chat/code-tool";
import { chatToolSet, chatToolSpecs } from "@/lib/tools/chat-tools";
import { READ_OUTPUT_TOOL } from "@/lib/tools/tool-output";
import type { MemoryOp } from "@/lib/chat/memory";
import { modelFetch, modelPost } from "@/lib/chat/model-fetch";
import { providerHeaders } from "@/lib/models/device-providers";
import { isLocalModel, ownSampling } from "@/lib/models/local-label";
import { requestFields } from "@/lib/models/model-options";
import type { ProviderInfo } from "@/lib/models/providers";
import { offeredModels } from "@/lib/models/model-choice";
import type { ChatSettings, Role } from "@/types/chat";
import { translator } from "@/lib/i18n/core";

export type { StreamHandlers, Usage } from "@/lib/chat/sse";
export { StreamCut } from "@/lib/chat/sse";

/** Extra tokens a reply may use for reasoning when Think is on. */
export const THINK_TOKENS = 4096;

/** A research report's minimum reply length. */
export const RESEARCH_TOKENS = 3072;

export interface ModelInfo {
  id: string;
  /** Max tokens the model sees at once (prompt + reply), when the server reports it. */
  context_length?: number;
  /** Our hosted models: the smaller window chats use (NEURALGTR_CHAT_CONTEXT); Code keeps `context_length`. */
  chat_context?: number;
  /** The server can read images with this model (llama.cpp with a vision projector). */
  vision?: boolean;
  /** The server can watch videos with this model (llama.cpp with a vision projector, declared `+video`; docs/product/web.md#video). */
  video?: boolean;
  /** A research model (tiny, for experiments, not everyday use): kept apart in the picker and never chosen by default. */
  research?: boolean;
  /** One of the user's own external models (docs/product/providers.md): which connection serves it. */
  provider?: ProviderInfo;
  /** This deployment's content setting applies to its chats (NEURALGTR_CONTENT_POLICY, lib/content-policy.ts). */
  filtered?: boolean;
  /** External models, from the model catalog (docs/product/providers.md#model-catalog): the longest reply it writes. */
  max_output?: number;
  /** External models, from the model catalog: US dollars per million tokens. */
  pricing?: ModelPricing;
  /** External models, from the model catalog: false when the model can't call tools (it is sent none). */
  tools?: false;
}

/** The window a chat with this model fits its history into: the chat cap of our hosted models, else the whole window. */
export const chatWindow = (m: ModelInfo | undefined) => m?.chat_context ?? m?.context_length;

export interface OutgoingMessage {
  role: Role | "tool";
  content: string | ContentPart[] | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  reasoning_content?: string;
}

export async function fetchModels(): Promise<ModelInfo[]> {
  const res = await fetch("/api/models", { cache: "no-store", headers: providerHeaders() });
  const json = (await res.json()) as { data?: ModelInfo[]; error?: string };
  if (!res.ok) throw new Error(errorText(json.error, "Failed to load models"));
  // GTR is left out while it waits for v8 (lib/models/model-choice.ts `GTR_HIDDEN`).
  return offeredModels(json.data ?? []);
}

/** Folds older turns into a long chat's running summary (lib/chat/context.ts); null when it failed. */
export async function summarize(model: string, prompt: string): Promise<string | null> {
  try {
    const res = await modelPost(model, "/api/summary", JSON.stringify({ model, prompt }));
    if (!res.ok) return null;
    return ((await res.json()) as { summary?: string | null }).summary ?? null;
  } catch {
    return null;
  }
}

/** Asks GTR to name a chat from its first exchange; null keeps the current title. */
export async function fetchTitle(model: string, user: string, reply: string): Promise<string | null> {
  try {
    const res = await modelPost(model, "/api/title", JSON.stringify({ model, user, reply }));
    return ((await res.json()) as { title?: string | null }).title ?? null;
  } catch {
    return null;
  }
}

/** Writes a skill with AI from what the user described (lib/tools/skill-writer.ts); throws with a message to show. */
export async function draftSkill(
  model: string,
  request: string,
  where: "chat" | "code",
  current?: { name: string; description: string; body: string },
): Promise<{ name: string; description: string; body: string }> {
  const res = await modelPost(model, "/api/skill-draft", JSON.stringify({ model, request, where, current }));
  const json = (await res.json().catch(() => ({}))) as { skill?: { name: string; description: string; body: string }; error?: string };
  if (!res.ok || !json.skill) throw new Error(json.error ?? "Couldn't write the skill.");
  return json.skill;
}

/** Asks GTR what to change in its memory after a message (lib/chat/memory.ts). Empty on any error. */
export async function fetchMemoryOps(model: string, message: string, known: string[], reply: string): Promise<MemoryOp[]> {
  try {
    const res = await modelPost(model, "/api/memory", JSON.stringify({ model, message, known, reply }));
    return ((await res.json()) as { ops?: MemoryOp[] }).ops ?? [];
  } catch {
    return [];
  }
}

/** The tools a chat request offers: Python, and computer access when it is on (use-chat turns it off where it doesn't apply). */
export function chatTools(
  settings: Pick<ChatSettings, "codeTool" | "computerAccess" | "browserTools" | "mcpTools" | "webSearch" | "autoSearch" | "research" | "memoryTools" | "memoryRecall" | "skillsTool" | "mediaTools" | "outputTool" | "noTools" | "managedPolicy"> & {
    /** The chat's model can control the screen (or the chat switches to one that can): screen tools while it's on. */
    screenTools?: boolean;
    /** Code is on this computer: continue_in_code (lib/agent/handoff.ts), use-chat leaves it out of private and shared chats. */
    codeHandoff?: boolean;
    /** Whether the web tools are offered, when that isn't what the search settings of this request say (use-chat.ts). */
    webTools?: boolean;
  },
): unknown[] {
  if (settings.noTools) return [];
  const set = {
    ...chatToolSet({
      computer: settings.computerAccess,
      browser: !!settings.browserTools,
      webSearch: settings.webSearch,
      autoSearch: settings.autoSearch,
      research: settings.research,
      memory: !!settings.memoryTools,
      memoryRecall: settings.memoryRecall,
      skills: !!settings.skillsTool,
      mcp: settings.mcpTools,
      media: settings.mediaTools,
      privateOrShared: false,
      seesScreen: !!settings.screenTools,
      code: !!settings.codeHandoff,
    }),
    ...(settings.webTools === undefined ? {} : { web: settings.webTools }),
  };
  const all = [...(settings.codeTool ? [RUN_PYTHON_TOOL] : []), ...chatToolSpecs(set), ...(settings.outputTool ? [READ_OUTPUT_TOOL] : [])];
  // Tools a team's managed policy turns off are never offered (docs/product/code.md#managed-policy).
  const policy = settings.managedPolicy;
  return policy ? all.filter((t) => !toolOff(policy, (t as { function: { name: string } }).function.name)) : all;
}

/** A model on this computer says how far it has read the prompt (llama-server's `return_progress`): the wait line shows it. */
const progressField = (model: unknown) => (typeof model === "string" && isLocalModel(model) ? { return_progress: true } : {});

/** Streams a chat completion from the proxy, parsing OpenAI-style SSE chunks. */
export async function streamChat(
  messages: OutgoingMessage[],
  settings: ChatSettings,
  handlers: StreamHandlers,
  signal: AbortSignal,
  /** Extra request fields (e.g. sampler settings) for the model server. */
  extra: Record<string, unknown> = {},
): Promise<void> {
  const modelOpts = settings.modelOptions?.[settings.model];
  // A model of the user's own on this computer brings settings of its own, closer to it than the app's general ones.
  const own = ownSampling(settings.model);
  const maxTokens = modelOpts?.maxTokens ?? own.maxTokens ?? settings.maxTokens;
  const payload = JSON.stringify({
    model: settings.model,
    messages,
    temperature: own.temperature ?? settings.temperature,
    // Reasoning counts toward max_tokens, so Think mode gets its own budget on top of the reply's.
    max_tokens:
      (settings.research ? Math.max(maxTokens, RESEARCH_TOKENS) : maxTokens) +
      (settings.think ? THINK_TOKENS : 0),
    stream: true,
    read_links: settings.readLinks,
    web_search: settings.research ? "research" : settings.webSearch ? "on" : settings.autoSearch ? "auto" : false,
    // Qwen-style reasoning switch (llama.cpp's server; other servers ignore it).
    chat_template_kwargs: { enable_thinking: settings.think },
    ...(chatTools(settings).length ? { tools: chatTools(settings) } : {}),
    // Ask for exact token counts in a final chunk (OpenAI convention; ignored by servers without it).
    stream_options: { include_usage: true },
    ...progressField(settings.model),
    // OpenAI's word for it; the MLX engine then writes nothing of the chat to disk.
    ...(settings.noStore && isLocalModel(settings.model) ? { store: false } : {}),
    // This model's own options (Settings → Models), then the caller's.
    ...requestFields(settings.model, modelOpts),
    ...extra,
  });
  // A background reply (reply_id) runs on without this tab; the stop button ends it on the server too.
  const replyId = typeof extra.reply_id === "string" ? extra.reply_id : undefined;
  if (replyId) signal.addEventListener("abort", () => void stopReply(replyId, settings.model), { once: true });
  await postReply(settings.model, payload, handlers, signal, replyId);
}

/**
 * Streams one completion with a request body of the caller's own (the coding agent, lib/agent): the same
 * proxy, provider headers and SSE parsing as `streamChat`, without the chat's settings.
 */
export async function streamCompletion(body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal): Promise<void> {
  const payload = JSON.stringify({ stream: true, stream_options: { include_usage: true }, read_links: false, web_search: false, ...progressField(body.model), ...body });
  await postReply(typeof body.model === "string" ? body.model : undefined, payload, handlers, signal);
}

/**
 * A request turned away by a usage limit (429: our allowance or limiter, or a provider's quota) for longer than the app
 * waits, or after it has tried enough times. Scripts tell it apart from a failure: `ngtr` reports it as `limited`
 * (docs/product/code.md#ngtr-for-scripts).
 */
export class LimitReached extends Error {
  /** When the limit said to come back, in ms; null when it didn't say. */
  retryAfter: number | null;
  constructor(message: string, retryAfter: number | null) {
    super(message);
    this.name = "LimitReached";
    this.retryAfter = retryAfter;
  }
}

/** A request that didn't get a reply: the HTTP status the server answered with, or no answer at all. */
export type Failure =
  | { kind: "status"; status: number; /** Retry-After, in ms. */ retryAfter: number | null; /** Our limiter, or a provider's limit that said when to come back. */ rateLimit: boolean }
  | { kind: "network"; offline: boolean }
  /** The request went out and nothing came back for too long (`FIRST_BYTE_MS`, `IDLE_MS`); `count` is how many times so far. */
  | { kind: "stalled"; count: number };

/** Statuses that mean "busy or briefly down" (a gateway, an overloaded provider), worth another try. */
const TRANSIENT = new Set([502, 503, 504, 520, 521, 522, 523, 524, 529]);
const MAX_RATE_RETRIES = 8;
const MAX_SERVER_RETRIES = 4;
/** A Retry-After longer than this isn't waited for. */
export const MAX_RETRY_AFTER_MS = 15 * 60_000;
/** How long the app keeps trying while the network is down (a phone between Wi-Fi and mobile data, a train). */
export const NETWORK_BUDGET_MS = 60 * 60_000;
/** A reply that hasn't started after this long is treated as hung and sent again (a cold GPU starts well within it). */
export const FIRST_BYTE_MS = 5 * 60_000;
/** A reply that started and then sent nothing for this long is treated as hung. */
export const IDLE_MS = 2 * 60_000;
const MAX_STALL_RETRIES = 2;

/**
 * 1, 2, 4 … 30 s, each between half and all of that at random ("equal jitter"), so the clients a busy provider or a
 * network blip turned away together don't all come back in the same second.
 */
const backoff = (attempt: number) => {
  const base = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
  return Math.round(base / 2 + (Math.random() * base) / 2);
};
/** A wait the server named, plus up to a tenth more at random (never less than it asked). */
const spread = (ms: number) => Math.round(ms * (1 + Math.random() / 10));

/**
 * How long to wait before trying again (ms), or null to give up (docs/product/web.md#retries). Rate limits
 * wait the time the server names (up to 15 minutes); a daily limit or a provider quota without Retry-After
 * isn't retried. Gateway and overload errors back off (about 1, 2, 4, 8 s, with jitter). A lost connection keeps trying for up
 * to an hour (`networkMs` is the time spent waiting on it so far). A hung request is sent again twice.
 * Anything else is an answer to show.
 */
export function retryWait(f: Failure, attempt: number, networkMs = 0): number | null {
  if (f.kind === "network") return networkMs >= NETWORK_BUDGET_MS ? null : backoff(attempt);
  if (f.kind === "stalled") return f.count <= MAX_STALL_RETRIES ? 1000 : null;
  if (f.retryAfter !== null && f.retryAfter > MAX_RETRY_AFTER_MS) return null;
  if (f.status === 429) {
    if (!f.rateLimit || attempt >= MAX_RATE_RETRIES) return null;
    return spread(Math.max(1000, f.retryAfter ?? 5000));
  }
  if (TRANSIENT.has(f.status) && attempt < MAX_SERVER_RETRIES) return Math.max(f.retryAfter === null ? 0 : spread(f.retryAfter), backoff(attempt));
  return null;
}

/** What the user sees while the app waits to try again. */
export function retryNote(f: Failure, ms: number): string {
  const t = translator("chat");
  const secs = Math.max(1, Math.round(ms / 1000));
  const when = secs >= 90 ? t("retry.minutes", { count: Math.round(secs / 60) }) : t("retry.seconds", { count: secs });
  if (f.kind === "network") return f.offline ? t("retry.offline") : t("retry.dropped", { when });
  if (f.kind === "stalled") return t("retry.stalled");
  if (f.status === 429) return t("retry.rateLimit", { when });
  return t("retry.busy", { when });
}

/** Retry-After as ms: whole seconds or an HTTP date. */
function retryAfterMs(res: Response): number | null {
  const v = res.headers.get("Retry-After");
  if (!v) return null;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * Sends a chat request and reads its reply, trying again on rate limits, busy servers and a lost connection
 * (`retryWait`). With a reply id the reply runs on the server whatever the connection does, so a retry first
 * follows it by id from where it broke off (the bytes of the whole events read so far) and only sends it again,
 * from the start (`onRestart` drops what came), when the server doesn't have it (the request never got there, or the
 * server restarted). Without one, the request is sent again, also when it hangs:
 * nothing for `FIRST_BYTE_MS` before the reply starts, or for `IDLE_MS` once it has (a reply with an id runs on
 * the server, which has its own limits).
 */
async function postReply(model: string | undefined, payload: string, handlers: StreamHandlers, signal: AbortSignal, replyId?: string): Promise<void> {
  const t = translator("chat");
  let networkMs = 0;
  let stalls = 0;
  // Whether anything of the reply reached the handlers since the last start (then a retry starts it over).
  let got = false;
  let progress: ReplyProgress = newProgress();
  const startOver = () => {
    if (got) handlers.onRestart?.();
    got = false;
    progress = newProgress();
  };
  const mark = <A extends unknown[]>(fn?: (...a: A) => void) => (fn ? (...a: A) => ((got = true), fn(...a)) : undefined);
  const reading: StreamHandlers = {
    ...handlers,
    onDelta: mark(handlers.onDelta)!,
    onReasoning: mark(handlers.onReasoning),
    onSearch: mark(handlers.onSearch),
    onToolCallDelta: mark(handlers.onToolCallDelta),
  };
  for (let attempt = 0; ; attempt++) {
    let failure: Failure;
    let lastError: string;
    // This attempt's own stop: the user's stop, or the hang watchdog.
    const attemptStop = new AbortController();
    const stop = () => attemptStop.abort(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = (ms: number) => {
      if (replyId) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        attemptStop.abort(new DOMException("No answer", "AbortError"));
      }, ms);
    };
    watch(FIRST_BYTE_MS);
    try {
      // The reply may be running on the server already (the request got there, the answer didn't come back).
      const followed = attempt > 0 && replyId ? await followReply(replyId, model, reading, signal, progress) : false;
      if (followed) return;
      startOver();
      let res: Response;
      try {
        res = await modelPost(model, "/api/chat", payload, { signal: attemptStop.signal });
      } catch (e) {
        // A fetch that never got an answer rejects with a TypeError ("Failed to fetch", "Load failed").
        throw attemptStop.signal.aborted || !(e instanceof TypeError) ? e : new ConnectionLost(e.message);
      }
      if (res.ok && res.body) return await readReply(res.body, reading, () => watch(IDLE_MS), progress);
      const err = (await res.json().catch(() => ({}))) as { error?: unknown; rateLimit?: boolean };
      failure = { kind: "status", status: res.status, retryAfter: retryAfterMs(res), rateLimit: !!err.rateLimit };
      lastError = errorText(err.error, t("errors.requestFailed", { status: String(res.status) }));
    } catch (e) {
      if (stalled && !signal.aborted) {
        stalls++;
        failure = { kind: "stalled", count: stalls };
        lastError = t("errors.stalledOut", { count: stalls });
      } else {
        if (signal.aborted || !(e instanceof ConnectionLost)) throw e;
        failure = { kind: "network", offline: offline() };
        lastError = t("errors.connectionLost");
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
    const wait = retryWait(failure, attempt, networkMs);
    if (wait === null) throw failure.kind === "status" && failure.status === 429 ? new LimitReached(lastError, failure.retryAfter) : new Error(lastError);
    // Cut off after it started, for a caller that continues it from what came (the agent loop): its next request
    // goes through these same waits.
    if (got && !replyId && handlers.keepPartial) throw new StreamCut(lastError, failure.kind === "stalled" ? t("errors.stalledMidReply") : t("errors.droppedMidReply"));
    // Without a reply id it is sent again from the start: what came so far is dropped now, so the reply shows the
    // note while it waits. With one, what came stays: the reply goes on from there if the server still has it.
    if (!replyId) startOver();
    handlers.onRetry?.(retryNote(failure, wait));
    const waited = await pause(wait, signal);
    if (failure.kind === "network") networkMs += waited;
    handlers.onRetry?.(null);
  }
}

/** Waits `ms` (sooner when the browser comes back online); returns the time waited. Rejects on stop. */
function pause(ms: number, signal: AbortSignal): Promise<number> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener("abort", stop);
      if (typeof window !== "undefined") window.removeEventListener("online", done);
      resolve(Date.now() - start);
    };
    const stop = () => {
      clearTimeout(t);
      if (typeof window !== "undefined") window.removeEventListener("online", done);
      reject(signal.reason);
    };
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", stop, { once: true });
    if (typeof window !== "undefined") window.addEventListener("online", done, { once: true });
  });
}

/** Stops a background reply where it runs (the stop button): our server, or the computer that has `model`. */
export const stopReply = (id: string, model: string | undefined) =>
  modelFetch(model, `/api/chat/replies/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }).catch(() => undefined);

/**
 * Puts a message into a background reply's running search or deep research (steering, lib/chat/steer.ts). False when
 * it can't join (the reply moved on to writing, the server lost it, a network error): the message then waits its turn.
 */
export async function joinReply(id: string, model: string | undefined, text: string): Promise<boolean> {
  try {
    const res = await modelFetch(model, `/api/chat/replies/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    return res.ok && ((await res.json()) as { joined?: unknown }).joined === true;
  } catch {
    return false;
  }
}

/**
 * Follows a background reply from its start (another tab, or after a reload), where `model` runs: the same events
 * as `streamChat`. Returns false when the server no longer has it (it ended a while ago, or
 * the server restarted).
 */
export async function followReply(id: string, model: string | undefined, handlers: StreamHandlers, signal: AbortSignal, progress?: ReplyProgress): Promise<boolean> {
  let res: Response;
  try {
    res = await modelFetch(model, `/api/chat/replies/${encodeURIComponent(id)}${progress?.bytes ? `?from=${progress.bytes}` : ""}`, { signal });
  } catch (e) {
    throw signal.aborted || !(e instanceof TypeError) ? e : new ConnectionLost(e.message);
  }
  if (res.status === 404) return false;
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(errorText(err.error, `Request failed (${res.status})`));
  }
  await readReply(res.body, handlers, undefined, progress);
  return true;
}
