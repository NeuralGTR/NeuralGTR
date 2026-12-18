/**
 * The speed check for local models (docs/product/local-models.md#speed-check): how fast a model reads a prompt and writes
 * its answer on this computer, in tokens a second. The pure parts are here; local-models.ts sends the request through
 * the gateway once the model is loaded, so loading time never counts.
 */

/** Words for the prompt: plain, so any tokenizer reads them at about one token each. */
const WORDS = (
  "the river rose slowly over the old stone bridge while people in the village watched from the hill and talked about " +
  "the harvest the weather the market prices and the long road north that had been closed since the early spring rains"
).split(" ");

/** About 850 tokens to read, the size of a short document or a long message. */
const READ_WORDS = 800;
/** Enough written tokens for a steady rate, few enough that a slow computer finishes in a minute. */
export const WRITE_TOKENS = 128;

/**
 * The request: a prompt that starts with something new each time, so no engine answers it from its prompt cache
 * (`cache_prompt: false` tells llama-server too), a fixed length to write, and usage at the end of the stream.
 */
export function speedRequest(model: string, nonce: string): Record<string, unknown> {
  const text = Array.from({ length: READ_WORDS }, (_, i) => WORDS[(i * 7) % WORDS.length]).join(" ");
  return {
    model,
    messages: [{ role: "user", content: `Check ${nonce}.\n\n${text}\n\nRetell the text above as a long story.` }],
    max_tokens: WRITE_TOKENS,
    temperature: 0,
    stream: true,
    stream_options: { include_usage: true },
    cache_prompt: false,
  };
}

/** What the stream said: when the first token came, the token counts, and llama-server's own timings. */
export interface Measured {
  sentAt: number;
  firstAt: number | null;
  endAt: number;
  usage: { prompt_tokens?: number; completion_tokens?: number } | null;
  timings: { prompt_per_second?: number; predicted_per_second?: number } | null;
}

/** Reads one `data:` chunk of the stream into what the check keeps. */
export function readChunk(m: Measured, data: string, at: number): Measured {
  if (data === "[DONE]") return m;
  let c: { choices?: { delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }[]; usage?: Measured["usage"]; timings?: Measured["timings"] };
  try {
    c = JSON.parse(data) as typeof c;
  } catch {
    return m;
  }
  const d = c.choices?.[0]?.delta;
  const wrote = !!d && [d.content, d.reasoning_content, d.reasoning].some((x) => typeof x === "string" && x.length > 0);
  return { ...m, firstAt: m.firstAt ?? (wrote ? at : null), usage: c.usage ?? m.usage, timings: c.timings ?? m.timings };
}

export interface Speed {
  /** Prompt tokens read a second. */
  read: number;
  /** Tokens written a second. */
  write: number;
}

/**
 * Tokens a second, rounded: llama-server's own timings when it sent them, else worked out from the usage and the clock
 * (reading until the first token, writing after it). Null when the model wrote nothing to measure.
 */
export function speedOf(m: Measured): Speed | null {
  const t = m.timings;
  if (t?.prompt_per_second && t.predicted_per_second) return { read: Math.round(t.prompt_per_second), write: Math.round(t.predicted_per_second) };
  const read = m.usage?.prompt_tokens;
  const wrote = m.usage?.completion_tokens;
  if (!m.firstAt || !read || !wrote || wrote < 2) return null;
  const reading = (m.firstAt - m.sentAt) / 1000;
  const writing = (m.endAt - m.firstAt) / 1000;
  if (reading <= 0 || writing <= 0) return null;
  return { read: Math.round(read / reading), write: Math.round((wrote - 1) / writing) };
}
