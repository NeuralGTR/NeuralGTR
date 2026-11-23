import { memoryPrompt, parseMemories } from "@/lib/memory";
import { askModel } from "@/lib/server/models";
import { gate } from "@/lib/server/accounts/http";

/** Asks the model which facts in a user message are worth remembering. `{facts: []}` on any error. */
export async function POST(request: Request) {
  const who = gate(request);
  if (who instanceof Response) return who;
  const { model, message, known } = (await request.json()) as { model: string; message: string; known: string[] };
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
    const out = await askModel(model, memoryPrompt(message, known ?? []), signal, { maxTokens: 120 });
    return Response.json({ facts: parseMemories(out, known ?? []) });
  } catch {
    return Response.json({ facts: [] });
  }
}
