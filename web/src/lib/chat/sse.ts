/**
 * Reading a chat reply's server-sent events: OpenAI-style chunks (text, reasoning, tool calls in pieces, usage) plus
 * NeuralGTR's search progress. Shared by the web app's chat client (api-client.ts) and the browser extension's
 * side-panel chat (extension/src/pages/panel.ts), so it imports nothing that needs the app's page.
 */

import { translator } from "@/lib/i18n/core";
import { errorText } from "@/lib/chat/api-errors";
import { type DashState, newDashes, pushDashes } from "@/lib/chat/dashes";
import { endText, newSplit, pushText, type SplitState } from "@/lib/chat/thinking";
import type { FinishReason, SearchInfo, ToolCall } from "@/types/chat";

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  /** Prompt tokens read from the provider's prompt cache (counted inside `prompt_tokens`). */
  prompt_tokens_details?: { cached_tokens?: number };
}

/** Reading the prompt: `done` of `total` tokens that weren't in the server's cache. */
export interface ReadProgress {
  done: number;
  total: number;
}

export interface StreamHandlers {
  onDelta: (text: string) => void;
  /** Reasoning text (Think mode), streamed before the answer. */
  onReasoning?: (text: string) => void;
  onFinish: (reason: FinishReason, usage: Usage | null, toolCalls: ToolCall[]) => void;
  /** How much of the prompt has been read, from a server that says (a model on this computer). What it already had is left out. */
  onProgress?: (read: ReadProgress) => void;
  /** Web search progress, sent before the reply when `settings.webSearch` is on. */
  onSearch?: (info: SearchInfo) => void;
  /** Tool calls so far, while the model is still writing them (their arguments can be a whole file). */
  onToolCallDelta?: (calls: ToolCall[]) => void;
  /**
   * The connection dropped after the reply had started and it is being read again from its start (a
   * background reply followed by id, or the request sent again): drop what came so far.
   */
  onRestart?: () => void;
  /** Waiting to try again (`note` says why and for how long, for the user); null once it goes on. */
  onRetry?: (note: string | null) => void;
  /**
   * The caller continues a reply that was cut off after it started (the Code agent loop keeps what came and asks the
   * model to go on), so a dropped or stalled stream isn't sent again from the start: the request fails with `StreamCut`.
   * A reply followed by id goes on where it broke off either way.
   */
  keepPartial?: boolean;
  /** The reply is data, not something to read (a canvas edit, a summary, text read off a picture): its dashes stay. */
  verbatim?: boolean;
}

/**
 * How far a reply has been read: the bytes of its whole events so far and what they added up to. A reply that runs on
 * the server (a background reply) is followed again from `bytes` after a dropped connection, with the same progress,
 * so it goes on where it broke off instead of starting over (lib/chat/api-client.ts).
 */
export interface ReplyProgress {
  bytes: number;
  finish: FinishReason;
  usage: Usage | null;
  /** Streamed tool calls arrive in pieces, keyed by index. */
  calls: ToolCall[];
  /** Thinking written into the text, moved to the reasoning (lib/chat/thinking.ts). */
  split: SplitState;
  /** Em dashes rewritten in the text (lib/chat/dashes.ts). */
  dashes: DashState;
}

export const newProgress = (): ReplyProgress => ({ bytes: 0, finish: null, usage: null, calls: [], split: newSplit(), dashes: newDashes() });

/** The connection broke while a reply was being read (not a stop, not an error the server sent). */
export class ConnectionLost extends Error {}

/** A reply cut off after it started, for a caller that continues it (`keepPartial`); `note` says what happened. */
export class StreamCut extends Error {
  readonly note: string;
  constructor(message: string, note: string) {
    super(message);
    this.note = note;
  }
}

/** Reads a reply's OpenAI-style SSE chunks (plus NeuralGTR's search events) into `handlers`. */
export async function readReply(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  handlers: StreamHandlers,
  onChunk?: () => void,
  progress: ReplyProgress = newProgress(),
): Promise<void> {
  // Read and decode directly, not through `pipeThrough(new TextDecoderStream())`: that pipe is a
  // promise of its own, and when the fetch is aborted (stop, or deleting the chat) some browsers
  // report its AbortError as unhandled even though the read below catches it.
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    await readEvents(reader, decoder, handlers, onChunk, progress);
  } catch (e) {
    // Stopped or cut off: what was held to tell thinking from the answer is part of the reply so far (a stopped reply
    // keeps it, and a reply followed again from here goes on after it).
    flushHeld(progress, handlers, false);
    throw e;
  } finally {
    reader.releaseLock();
  }
}

async function readEvents(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  decoder: TextDecoder,
  handlers: StreamHandlers,
  /** Called on every piece read (the hang watchdog). */
  onChunk: (() => void) | undefined,
  progress: ReplyProgress,
): Promise<void> {
  let buffer = "";
  const encoder = new TextEncoder();
  const { calls } = progress;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array<ArrayBuffer>>;
    try {
      chunk = await reader.read();
    } catch (e) {
      // A stop rejects with an AbortError (passed on); anything else here is the connection breaking.
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      throw new ConnectionLost(e instanceof Error ? e.message : String(e));
    }
    const { value, done } = chunk;
    if (done) break;
    onChunk?.();
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      // Counted before it is handled: an event that throws (an error the server sent) isn't read again anyway.
      progress.bytes += encoder.encode(event).length + 2;
      const line = event.trim();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      const chunk = parsed(data) as {
        choices?: {
          delta?: {
            content?: string | null;
            reasoning_content?: string;
            /** What some OpenAI-compatible servers (vLLM, Ollama, OpenRouter) call reasoning_content. */
            reasoning?: string;
            tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
          };
          finish_reason: FinishReason | "tool_calls";
        }[];
        usage?: Usage | null;
        prompt_progress?: { total?: number; cache?: number; processed?: number };
        neuralgtr?: { search?: SearchInfo; cut?: boolean };
        error?: unknown;
      };
      if (chunk.error) throw new Error(errorText(chunk.error));
      // The reply runs on the server, and what the server was reading it from broke off (lib/server/replies.ts).
      if (chunk.neuralgtr?.cut) throw new Error(translator("chat")("errors.droppedMidReply"));
      if (chunk.neuralgtr?.search) handlers.onSearch?.(chunk.neuralgtr.search);
      const read = chunk.prompt_progress;
      if (read?.total) handlers.onProgress?.({ done: Math.max(0, (read.processed ?? 0) - (read.cache ?? 0)), total: Math.max(1, read.total - (read.cache ?? 0)) });
      if (chunk.usage) progress.usage = chunk.usage;
      const choice = chunk.choices?.[0];
      const thought = choice?.delta?.reasoning_content || choice?.delta?.reasoning;
      if (thought) handlers.onReasoning?.(thought);
      if (typeof choice?.delta?.content === "string" && choice.delta.content) {
        const r = pushText(progress.split, choice.delta.content);
        progress.split = r.state;
        if (r.reasoning) handlers.onReasoning?.(r.reasoning);
        if (r.text) showText(r.text, progress, handlers);
      }
      for (const t of choice?.delta?.tool_calls ?? []) {
        const c = (calls[t.index ?? 0] ??= { id: "", name: "", arguments: "" });
        if (t.id) c.id = t.id;
        if (t.function?.name) c.name += t.function.name;
        if (t.function?.arguments) c.arguments += t.function.arguments;
      }
      if (choice?.delta?.tool_calls?.length) handlers.onToolCallDelta?.(calls.filter((c) => c?.name));
      if (choice?.finish_reason) progress.finish = choice.finish_reason === "tool_calls" ? "stop" : choice.finish_reason;
    }
  }
  const toolCalls = calls.filter((c) => c?.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  flushHeld(progress, handlers, toolCalls.length > 0);
  handlers.onFinish(progress.finish, progress.usage, toolCalls);
}

/** An event's JSON; anything else (a broken server, a proxy's page) is said in words rather than as the parser's error. */
function parsed(data: string): object {
  try {
    const chunk: unknown = JSON.parse(data);
    if (chunk && typeof chunk === "object") return chunk;
  } catch {
    // Said below.
  }
  throw new Error(translator("chat")("errors.unreadable"));
}

/** Hands on reply text with its em dashes rewritten (lib/chat/dashes.ts), unless the caller wants it verbatim. */
function showText(text: string, progress: ReplyProgress, handlers: StreamHandlers) {
  if (handlers.verbatim) return handlers.onDelta(text);
  const r = pushDashes(progress.dashes, text);
  progress.dashes = r.state;
  if (r.text) handlers.onDelta(r.text);
}

/** Hands on the text held back by the thinking split (lib/chat/thinking.ts) and the dashes, and starts the split afresh. */
function flushHeld(progress: ReplyProgress, handlers: StreamHandlers, toolCalls: boolean) {
  const held = endText(progress.split, toolCalls);
  progress.split = newSplit();
  if (held.reasoning) handlers.onReasoning?.(held.reasoning);
  if (held.text) showText(held.text, progress, handlers);
  const { dashes } = progress;
  if (!dashes.held) return;
  progress.dashes = { ...dashes, line: dashes.line + dashes.held, held: "" };
  handlers.onDelta(dashes.held);
}
