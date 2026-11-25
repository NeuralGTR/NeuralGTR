import { gate } from "@/lib/server/accounts/http";
import { askModel } from "@/lib/server/models";
import { withConnections } from "@/lib/server/providers/context";
import { parseWrittenSkill, skillWriterPrompt } from "@/lib/tools/skill-writer";

/**
 * Writes a skill with AI (lib/tools/skill-writer.ts): `{skill}` for the editor to fill in, or `{error}`.
 * Nothing is saved here; the user checks the draft and saves it.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  return withConnections(request, who.user, () => handle(request));
}

async function handle(request: Request) {
  const { model, request: ask, where, current } = (await request.json().catch(() => ({}))) as {
    model?: unknown;
    request?: unknown;
    where?: unknown;
    current?: { name?: unknown; description?: unknown; body?: unknown };
  };
  if (typeof model !== "string" || !model || typeof ask !== "string" || !ask.trim()) {
    return Response.json({ error: "Say what the skill should do." }, { status: 400 });
  }
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const now = current && typeof current === "object" ? { name: str(current.name), description: str(current.description), body: str(current.body) } : undefined;
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]);
    const out = await askModel(model, skillWriterPrompt(ask, where === "code" ? "code" : "chat", now), signal, { maxTokens: 1200, temperature: 0.4 });
    const skill = parseWrittenSkill(out, now?.name || "new-skill", now?.name ? "" : ask);
    return skill ? Response.json({ skill }) : Response.json({ error: "The model didn't write a usable skill. Try again or describe it differently." }, { status: 502 });
  } catch {
    return Response.json({ error: "Couldn't reach the model. Try again in a moment." }, { status: 502 });
  }
}
