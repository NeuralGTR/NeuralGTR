/**
 * Passes a model server's SSE stream through unchanged while watching for the OpenAI
 * `usage` chunk (`stream_options.include_usage`), so per-account token counts can be kept
 * (docs/product/accounts.md#usage-and-limits). `onDone` runs once, when the stream ends or is cancelled,
 * with the last usage seen (null when the server sent none).
 */
export interface StreamUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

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
        const u = (JSON.parse(data.slice(5)) as { usage?: Partial<StreamUsage> | null }).usage;
        if (u && typeof u.prompt_tokens === "number") {
          usage = { prompt_tokens: u.prompt_tokens, completion_tokens: u.completion_tokens ?? 0 };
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
