import { gate } from "@/lib/server/accounts/http";
import { follow, steerReply, stopReply, validReplyId } from "@/lib/server/replies";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

type Params = { params: Promise<{ id: string }> };

/**
 * A reply that runs on without the browser (lib/server/replies.ts): GET follows it from the
 * start (another tab, a reload) or, with `?from=<bytes>`, from where a dropped connection broke off, POST `{ text }` puts a message into its running search or deep research
 * (steering; `{ joined: false }` when it has moved on to writing, so the message waits), DELETE stops it (the stop button). 404 when this server doesn't
 * have it: it ended a while ago, the server restarted, or it belongs to someone else.
 */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const who = await gate(request);
  if (who instanceof Response) return who;
  const from = Number(new URL(request.url).searchParams.get("from") ?? 0);
  const stream = validReplyId(id) && Number.isSafeInteger(from) && from >= 0 ? follow(id, who.user?.id ?? null, from) : null;
  if (!stream) return Response.json({ error: errorText("replies.gone") }, { status: 404 });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
}

export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  const who = await gate(request);
  if (who instanceof Response) return who;
  const stopped = validReplyId(id) && stopReply(id, who.user?.id ?? null);
  return Response.json({ stopped }, { status: stopped ? 200 : 404 });
}

export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const who = await gate(request);
  if (who instanceof Response) return who;
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return Response.json({ error: "text is required" }, { status: 400 });
  const joined = validReplyId(id) && steerReply(id, who.user?.id ?? null, text);
  return Response.json({ joined });
}
