import type { ContentPart } from "@/lib/chat/attachments";
import { errorText } from "@/lib/chat/api-errors";
import { RUN_PYTHON_TOOL } from "@/lib/chat/code-tool";
import { chatToolSet, chatToolSpecs } from "@/lib/tools/chat-tools";
import type { MemoryOp } from "@/lib/chat/memory";
import { providerHeaders } from "@/lib/models/device-providers";
import { requestFields } from "@/lib/models/model-options";
import type { ProviderInfo } from "@/lib/models/providers";
import type { ChatSettings, FinishReason, Role, SearchInfo, ToolCall } from "@/types/chat";

/** Extra tokens a reply may use for reasoning when Think is on. */
export const THINK_TOKENS = 4096;

/** A research report's minimum reply length. */
export const RESEARCH_TOKENS = 3072;

export interface ModelInfo {
  id: string;
  /** Max tokens the model sees at once (prompt + reply), when the server reports it. */
  context_length?: number;
  /** The server can read images with this model (llama.cpp with a vision projector). */
  vision?: boolean;
  /** A research model (tiny, for experiments, not everyday use): kept apart in the picker and never chosen by default. */
  research?: boolean;
  /** One of the user's own external models (docs/product/providers.md): which connection serves it. */
  provider?: ProviderInfo;
  /** This deployment's content setting applies to its chats (NEURALGTR_CONTENT_POLICY, lib/content-policy.ts). */
  filtered?: boolean;
}

export interface OutgoingMessage {
  role: Role | "tool";
  content: string | ContentPart[] | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export async function fetchModels(): Promise<ModelInfo[]> {
  const res = await fetch("/api/models", { cache: "no-store", headers: providerHeaders() });
  const json = (await res.json()) as { data?: ModelInfo[]; error?: string };
  if (!res.ok) throw new Error(errorText(json.error, "Failed to load models"));
  return json.data ?? [];
}

/** Folds older turns into a long chat's running summary (lib/chat/context.ts); null when it failed. */
export async function summarize(model: string, prompt: string): Promise<string | null> {
  try {
    const res = await fetch("/api/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...providerHeaders() },
      body: JSON.stringify({ model, prompt }),
    });
    if (!res.ok) return null;
    return ((await res.json()) as { summary?: string | null }).summary ?? null;
  } catch {
    return null;
  }
}

/** Asks GTR to name a chat from its first exchange; null keeps the current title. */
export async function fetchTitle(model: string, user: string, reply: string): Promise<string | null> {
  try {
    const res = await fetch("/api/title", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...providerHeaders() },
      body: JSON.stringify({ model, user, reply }),
    });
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
  const res = await fetch("/api/skill-draft", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...providerHeaders() },
    body: JSON.stringify({ model, request, where, current }),
  });
  const json = (await res.json().catch(() => ({}))) as { skill?: { name: string; description: string; body: string }; error?: string };
  if (!res.ok || !json.skill) throw new Error(json.error ?? "Couldn't write the skill.");
  return json.skill;
}

/** Asks GTR what to change in its memory after a message (lib/chat/memory.ts). Empty on any error. */
export async function fetchMemoryOps(model: string, message: string, known: string[], reply: string): Promise<MemoryOp[]> {
  try {
    const res = await fetch("/api/memory", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...providerHeaders() },
      body: JSON.stringify({ model, message, known, reply }),
    });
    return ((await res.json()) as { ops?: MemoryOp[] }).ops ?? [];
  } catch {
    return [];
  }
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface StreamHandlers {
  onDelta: (text: string) => void;
  /** Reasoning text (Think mode), streamed before the answer. */
  onReasoning?: (text: string) => void;
  onFinish: (reason: FinishReason, usage: Usage | null, toolCalls: ToolCall[]) => void;
  /** Web search progress, sent before the reply when `settings.webSearch` is on. */
  onSearch?: (info: SearchInfo) => void;
  /** Tool calls so far, while the model is still writing them (their arguments can be a whole file). */
  onToolCallDelta?: (calls: ToolCall[]) => void;
}

/** The tools a chat request offers: Python, and computer access when it is on (use-chat turns it off where it doesn't apply). */
export function chatTools(settings: Pick<ChatSettings, "codeTool" | "computerAccess" | "webSearch" | "autoSearch" | "research" | "memoryTools" | "skillsTool">): unknown[] {
  const set = chatToolSet({
    computer: settings.computerAccess,
    webSearch: settings.webSearch,
    autoSearch: settings.autoSearch,
    research: settings.research,
    memory: !!settings.memoryTools,
    skills: !!settings.skillsTool,
    privateOrShared: false,
  });
  return [...(settings.codeTool ? [RUN_PYTHON_TOOL] : []), ...chatToolSpecs(set)];
}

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
  const maxTokens = modelOpts?.maxTokens ?? settings.maxTokens;
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...providerHeaders() },
    signal,
    body: JSON.stringify({
      model: settings.model,
      messages,
      temperature: settings.temperature,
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
      // This model's own options (Settings → Models), then the caller's.
      ...requestFields(settings.model, modelOpts),
      ...extra,
    }),
  });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(errorText(err.error, `Request failed (${res.status})`));
  }
  // A background reply (reply_id) runs on without this tab; the stop button ends it on the server too.
  if (typeof extra.reply_id === "string") {
    const id = extra.reply_id;
    signal.addEventListener("abort", () => void stopReply(id), { once: true });
  }
  await readReply(res.body, handlers);
}

/**
 * Streams one completion with a request body of the caller's own (the coding agent, lib/agent): the same
 * proxy, provider headers and SSE parsing as `streamChat`, without the chat's settings.
 */
export async function streamCompletion(body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal): Promise<void> {
  const payload = JSON.stringify({ stream: true, stream_options: { include_usage: true }, read_links: false, web_search: false, ...body });
  // Every tool step of an agent turn is one request, so a quick run of steps can reach the per-minute or
  // concurrent-reply limit. The limit stays as it is: the step waits the time the server names and tries again.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...providerHeaders() },
      signal,
      body: payload,
    });
    if (res.ok && res.body) return readReply(res.body, handlers);
    const err = (await res.json().catch(() => ({}))) as { error?: unknown; rateLimit?: boolean; concurrent?: boolean };
    const wait = rateLimitWait(res, err, attempt);
    if (wait === null) throw new Error(errorText(err.error, `Request failed (${res.status})`));
    await sleep(wait, signal);
  }
}

/** Retries a rate-limited step for up to ~3 minutes in all; a daily limit (no `rateLimit`) is not retried. */
const MAX_RATE_RETRIES = 6;

/** How long to wait before retrying a 429 (ms), or null to give up. Exported for tests. */
export function rateLimitWait(res: Pick<Response, "status" | "headers">, err: { rateLimit?: boolean }, attempt: number): number | null {
  if (res.status !== 429 || !err.rateLimit || attempt >= MAX_RATE_RETRIES) return null;
  const secs = Number(res.headers.get("Retry-After") ?? NaN);
  return Math.min(60, Math.max(1, Number.isFinite(secs) ? secs : 5)) * 1000;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Stops a background reply on the server (the stop button). */
export const stopReply = (id: string) =>
  fetch(`/api/chat/replies/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }).catch(() => undefined);

/**
 * Follows a background reply from its start (another tab, or after a reload): the same events
 * as `streamChat`. Returns false when the server no longer has it (it ended a while ago, or
 * the server restarted).
 */
export async function followReply(id: string, handlers: StreamHandlers, signal: AbortSignal): Promise<boolean> {
  const res = await fetch(`/api/chat/replies/${encodeURIComponent(id)}`, { signal });
  if (res.status === 404) return false;
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(errorText(err.error, `Request failed (${res.status})`));
  }
  await readReply(res.body, handlers);
  return true;
}

/** Reads a reply's OpenAI-style SSE chunks (plus NeuralGTR's search events) into `handlers`. */
async function readReply(body: ReadableStream<Uint8Array<ArrayBuffer>>, handlers: StreamHandlers): Promise<void> {
  // Read and decode directly, not through `pipeThrough(new TextDecoderStream())`: that pipe is a
  // promise of its own, and when the fetch is aborted (stop, or deleting the chat) some browsers
  // report its AbortError as unhandled even though the read below catches it.
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    await readEvents(reader, decoder, handlers);
  } finally {
    reader.releaseLock();
  }
}

async function readEvents(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  decoder: TextDecoder,
  handlers: StreamHandlers,
): Promise<void> {
  let buffer = "";
  let finish: FinishReason = null;
  let usage: Usage | null = null;
  // Streamed tool calls arrive in pieces, keyed by index.
  const calls: ToolCall[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      const line = event.trim();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      const chunk = JSON.parse(data) as {
        choices?: {
          delta: {
            content?: string;
            reasoning_content?: string;
            tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
          };
          finish_reason: FinishReason | "tool_calls";
        }[];
        usage?: Usage | null;
        neuralgtr?: { search?: SearchInfo };
        error?: unknown;
      };
      if (chunk.error) throw new Error(errorText(chunk.error));
      if (chunk.neuralgtr?.search) handlers.onSearch?.(chunk.neuralgtr.search);
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (choice?.delta.reasoning_content) handlers.onReasoning?.(choice.delta.reasoning_content);
      if (choice?.delta.content) handlers.onDelta(choice.delta.content);
      for (const t of choice?.delta.tool_calls ?? []) {
        const c = (calls[t.index ?? 0] ??= { id: "", name: "", arguments: "" });
        if (t.id) c.id = t.id;
        if (t.function?.name) c.name += t.function.name;
        if (t.function?.arguments) c.arguments += t.function.arguments;
      }
      if (choice?.delta.tool_calls?.length) handlers.onToolCallDelta?.(calls.filter((c) => c?.name));
      if (choice?.finish_reason) finish = choice.finish_reason === "tool_calls" ? "stop" : choice.finish_reason;
    }
  }
  handlers.onFinish(
    finish,
    usage,
    calls.filter((c) => c?.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` })),
  );
}
