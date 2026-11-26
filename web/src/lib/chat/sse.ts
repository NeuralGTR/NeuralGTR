/**
 * Reading a chat reply's server-sent events: OpenAI-style chunks (text, reasoning, tool calls in pieces, usage) plus
 * NeuralGTR's search progress. Shared by the web app's chat client (api-client.ts) and the browser extension's
 * side-panel chat (extension/src/pages/panel.ts), so it imports nothing that needs the app's page.
 */

import { errorText } from "@/lib/chat/api-errors";
import type { FinishReason, SearchInfo, ToolCall } from "@/types/chat";

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  /** Prompt tokens read from the provider's prompt cache (counted inside `prompt_tokens`). */
  prompt_tokens_details?: { cached_tokens?: number };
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
  /**
   * The connection dropped after the reply had started and it is being read again from its start (a
   * background reply followed by id, or the request sent again): drop what came so far.
   */
  onRestart?: () => void;
  /** Waiting to try again (`note` says why and for how long, for the user); null once it goes on. */
  onRetry?: (note: string | null) => void;
}

/** The connection broke while a reply was being read (not a stop, not an error the server sent). */
export class ConnectionLost extends Error {}

/** Reads a reply's OpenAI-style SSE chunks (plus NeuralGTR's search events) into `handlers`. */
export async function readReply(body: ReadableStream<Uint8Array<ArrayBuffer>>, handlers: StreamHandlers, onChunk?: () => void): Promise<void> {
  // Read and decode directly, not through `pipeThrough(new TextDecoderStream())`: that pipe is a
  // promise of its own, and when the fetch is aborted (stop, or deleting the chat) some browsers
  // report its AbortError as unhandled even though the read below catches it.
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    await readEvents(reader, decoder, handlers, onChunk);
  } finally {
    reader.releaseLock();
  }
}

async function readEvents(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  decoder: TextDecoder,
  handlers: StreamHandlers,
  /** Called on every piece read (the hang watchdog). */
  onChunk?: () => void,
): Promise<void> {
  let buffer = "";
  let finish: FinishReason = null;
  let usage: Usage | null = null;
  // Streamed tool calls arrive in pieces, keyed by index.
  const calls: ToolCall[] = [];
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
