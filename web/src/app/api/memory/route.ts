import { MEMORY_SCHEMA, memoryPrompt, parseMemoryOps } from "@/lib/chat/memory";
import { askModel } from "@/lib/server/models";
import { gate } from "@/lib/server/accounts/http";
import { withConnections } from "@/lib/server/providers/context";

/**
 * Asks the model what to change in the user's memory after a message (lib/chat/memory.ts):
 * `{ops: [...]}` (add / update n / delete n) against the numbered `known` list.
 * `{ops: []}` on any error. The browser applies them with its own guards.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  return withConnections(request, who.user, () => handle(request));
}

async function handle(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { model?: unknown; message?: unknown; reply?: unknown; known?: unknown };
  const model = typeof body.model === "string" ? body.model : "";
  const message = typeof body.message === "string" ? body.message : "";
  const reply = typeof body.reply === "string" ? body.reply : "";
  const known = Array.isArray(body.known)
    ? body.known.filter((k): k is string => typeof k === "string").slice(0, 50).map((k) => k.slice(0, 300))
    : [];
  if (!model || !message.trim()) return Response.json({ ops: [] });
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
    const out = await askModel(model, memoryPrompt(message, known, reply, new Date().toISOString().slice(0, 10)), signal, {
      maxTokens: 300,
      // Structured output (a grammar on llama-server); servers that ignore it get the same prompt.
      responseFormat: { type: "json_schema", json_schema: { name: "memory_changes", schema: MEMORY_SCHEMA } },
    });
    return Response.json({ ops: parseMemoryOps(out, known.length) });
  } catch {
    return Response.json({ ops: [] });
  }
}
