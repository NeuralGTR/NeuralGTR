import { cleanTitle, titlePrompt } from "@/lib/chat/chat-title";
import { askModel } from "@/lib/server/models";
import { gate } from "@/lib/server/accounts/http";
import { withConnections } from "@/lib/server/providers/context";

/** Asks the model for a short chat title from the first exchange. `{title: null}` means keep the old one. */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  return withConnections(request, who.user, () => handle(request));
}

async function handle(request: Request) {
  const { model, user, reply } = (await request.json()) as { model: string; user: string; reply: string };
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    const out = await askModel(model, titlePrompt(user, reply), signal, { maxTokens: 24, temperature: 0.2 });
    return Response.json({ title: cleanTitle(out, reply) });
  } catch {
    return Response.json({ title: null });
  }
}
