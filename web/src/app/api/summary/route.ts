import { gate } from "@/lib/server/accounts/http";
import { withConnections } from "@/lib/server/providers/context";
import { askModel } from "@/lib/server/models";
import { isExternalModel } from "@/lib/models/providers";

/**
 * Folds older turns of a long chat into its running summary, a structured checkpoint (lib/chat/context.ts
 * builds the prompt in the browser, lib/chat/checkpoint.ts reads the reply); a quiz's answer key uses it too.
 * `{summary: null}` when the model could not be reached: the browser then drops the oldest turns without one.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  return withConnections(request, who.user, () => handle(request));
}

async function handle(request: Request) {
  const { model, prompt } = (await request.json().catch(() => ({}))) as { model?: unknown; prompt?: unknown };
  if (typeof model !== "string" || typeof prompt !== "string" || !prompt.trim()) {
    return Response.json({ error: "model and prompt are required" }, { status: 400 });
  }
  try {
    // A model on someone's own computer can take a minute just to read the turns.
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(isExternalModel(model) ? 180_000 : 60_000)]);
    const out = await askModel(model, prompt.slice(0, 60_000), signal, { maxTokens: 1000, temperature: 0.2 });
    // Reasoning models may wrap their thinking in <think>; the summary is what follows.
    const text = out.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    return Response.json({ summary: text || null });
  } catch {
    return Response.json({ summary: null });
  }
}
