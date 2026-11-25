import { gate } from "@/lib/server/accounts/http";
import { follow, stopReply, validReplyId } from "@/lib/server/replies";

type Params = { params: Promise<{ id: string }> };

/**
 * A reply that runs on without the browser (lib/server/replies.ts): GET follows it from the
 * start (another tab, a reload), DELETE stops it (the stop button). 404 when this server doesn't
 * have it: it ended a while ago, the server restarted, or it belongs to someone else.
 */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const who = await gate(request);
  if (who instanceof Response) return who;
  const stream = validReplyId(id) ? follow(id, who.user?.id ?? null) : null;
  if (!stream) return Response.json({ error: "This reply is no longer available." }, { status: 404 });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
}

export async function DELETE(request: Request, { params }: Params) {
  const { id } = await params;
  const who = await gate(request);
  if (who instanceof Response) return who;
  const stopped = validReplyId(id) && stopReply(id, who.user?.id ?? null);
  return Response.json({ stopped }, { status: stopped ? 200 : 404 });
}
