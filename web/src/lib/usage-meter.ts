import type { ReplyUsage } from "@/lib/accounts/allowance";

/**
 * Passes a model server's SSE stream through unchanged while watching for the OpenAI
 * `usage` chunk (`stream_options.include_usage`), so per-account token counts and the usage allowance's model
 * time can be kept (docs/product/accounts.md#usage-and-limits). llama-server puts its `timings` in the same chunk.
 * `onDone` runs once, when the stream ends or is cancelled, with the last usage seen (null when the server sent none).
 */
export type StreamUsage = ReplyUsage;

export function meterStream(
  source: ReadableStream<Uint8Array>,
  onDone: (usage: StreamUsage | null) => void,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  let buffer = "";
  let usage: StreamUsage | null = null;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      onDone(usage);
    } catch {
      // Metering must never break a reply.
    }
  };
  const scan = (text: string) => {
    buffer += text;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const data = line.trim();
      if (!data.startsWith("data:") || !data.includes('"usage"')) continue;
      try {
        const chunk = JSON.parse(data.slice(5)) as {
          usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
          timings?: { prompt_ms?: number; predicted_ms?: number };
        };
        const u = chunk.usage;
        if (u && typeof u.prompt_tokens === "number") {
          const cached = u.prompt_tokens_details?.cached_tokens;
          const t = chunk.timings;
          usage = {
            prompt_tokens: u.prompt_tokens,
            completion_tokens: u.completion_tokens ?? 0,
            ...(typeof cached === "number" ? { cached_tokens: cached } : {}),
            ...(t && typeof t === "object" ? { timings: { prompt_ms: t.prompt_ms, predicted_ms: t.predicted_ms } } : {}),
          };
        }
      } catch {
        // Not JSON: not ours to judge.
      }
    }
  };
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          scan(decoder.decode() + "\n");
          finish();
          controller.close();
          return;
        }
        scan(decoder.decode(value, { stream: true }));
        controller.enqueue(value);
      } catch (e) {
        finish();
        controller.error(e);
      }
    },
    cancel(reason) {
      finish();
      return reader.cancel(reason);
    },
  });
}
