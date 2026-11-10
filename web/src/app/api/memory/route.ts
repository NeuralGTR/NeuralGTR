import { memoryPrompt, parseMemories } from "@/lib/memory";
import { MODEL_API_URL } from "@/lib/server/config";

/** Asks the model which facts in a user message are worth remembering. `{facts: []}` on any error. */
export async function POST(request: Request) {
  const { model, message, known } = (await request.json()) as { model: string; message: string; known: string[] };
  try {
    const res = await fetch(`${MODEL_API_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: memoryPrompt(message, known ?? []) }],
        temperature: 0,
        max_tokens: 120,
        stream: false,
      }),
    });
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return Response.json({ facts: parseMemories(json.choices?.[0]?.message?.content ?? "", known ?? []) });
  } catch {
    return Response.json({ facts: [] });
  }
}
