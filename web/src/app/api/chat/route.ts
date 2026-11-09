import { MODEL_API_URL } from "@/lib/server/config";

/**
 * Proxies chat requests to the model server's OpenAI-compatible endpoint and
 * streams the server-sent events straight back to the browser.
 */
export async function POST(request: Request) {
  const body = await request.text();
  let upstream: Response;
  try {
    upstream = await fetch(`${MODEL_API_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: request.signal,
    });
  } catch {
    return Response.json(
      { error: `Model server unreachable at ${MODEL_API_URL}. Start it with \`uv run neuralgtr serve\`.` },
      { status: 502 },
    );
  }
  if (!upstream.ok || !upstream.body) {
    return Response.json({ error: await upstream.text() }, { status: upstream.status || 502 });
  }
  return new Response(upstream.body, {
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") ?? "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
