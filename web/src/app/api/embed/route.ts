import { EMBED_URL } from "@/lib/server/config";
import { gate } from "@/lib/server/accounts/http";
import { timed } from "@/lib/server/health";

/** Most texts per request and characters per text (one passage is ~500). */
const MAX_INPUTS = 128;
const MAX_CHARS = 4000;

/**
 * Embeds texts with the embedding server (`scripts/serve/embed.sh`, OpenAI-compatible
 * `/v1/embeddings`). 503 when it is not running: the browser then ranks by keywords only.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const { input } = (await request.json()) as { input?: unknown };
  if (!Array.isArray(input) || !input.length || input.length > MAX_INPUTS || !input.every((t) => typeof t === "string")) {
    return Response.json({ error: `input must be 1-${MAX_INPUTS} strings` }, { status: 400 });
  }
  let res: Response;
  try {
    res = await timed(
      "embedding",
      EMBED_URL,
      () =>
        fetch(`${EMBED_URL}/v1/embeddings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: "embed", input: input.map((t: string) => t.slice(0, MAX_CHARS)) }),
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
        }),
      request.signal,
    );
  } catch {
    return Response.json({ error: `Embedding server unreachable at ${EMBED_URL}` }, { status: 503 });
  }
  if (!res.ok) return Response.json({ error: await res.text() }, { status: 502 });
  const { data } = (await res.json()) as { data: { index: number; embedding: number[] }[] };
  const embeddings = [...data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  return Response.json({ embeddings });
}
