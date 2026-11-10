import { cleanTitle, titlePrompt } from "@/lib/chat-title";
import { MODEL_API_URL } from "@/lib/server/config";

/** Asks the model for a short chat title from the first exchange. `{title: null}` means keep the old one. */
export async function POST(request: Request) {
  const { model, user, reply } = (await request.json()) as { model: string; user: string; reply: string };
  try {
    const res = await fetch(`${MODEL_API_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: titlePrompt(user, reply) }],
        temperature: 0.2,
        max_tokens: 24,
        stream: false,
      }),
    });
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return Response.json({ title: cleanTitle(json.choices?.[0]?.message?.content ?? "", reply) });
  } catch {
    return Response.json({ title: null });
  }
}
