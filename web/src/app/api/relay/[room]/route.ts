import { clientOf, errorResponse, json, rateLimit, networkOf } from "@/lib/server/accounts/http";
import { isRoom, MAX_FRAME, type Role } from "@/lib/pairing/channel";
import { deliver, listen, RelayError, relayOn } from "@/lib/server/relay";

/**
 * The phone relay (docs/product/phone.md#the-relay): `GET ?as=desktop|phone` listens to a room as server-sent
 * events (`data: <frame>`), `POST ?as=…` passes one frame (the request body) to the other side. No account: the
 * room id is random and only the computer and the phone that scanned its code know it. 404 unless
 * `NEURALGTR_PHONE_RELAY=on`.
 */

type Ctx = { params: Promise<{ room: string }> };

async function args(request: Request, ctx: Ctx): Promise<{ room: string; as: Role } | Response> {
  if (!relayOn()) return json({ error: "Not found." }, { status: 404 });
  const { room } = await ctx.params;
  const as = new URL(request.url).searchParams.get("as");
  if (!isRoom(room) || (as !== "desktop" && as !== "phone")) return json({ error: "Not a pairing address." }, { status: 400 });
  return { room, as };
}

const relayError = (e: unknown) => (e instanceof RelayError ? json({ error: e.message }, { status: e.status }) : errorResponse(e));

export async function GET(request: Request, ctx: Ctx) {
  const a = await args(request, ctx);
  if (a instanceof Response) return a;
  try {
    rateLimit(`relay-listen:${networkOf(clientOf(request).ip)}`, 60, 60_000);
    const encoder = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const write = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            cleanup();
          }
        };
        const close = () => {
          cleanup();
          try {
            controller.close();
          } catch {}
        };
        // Frames are JSON on one line, so one `data:` line each.
        const stop = listen(a.room, a.as, {
          send: (f) => write(`data: ${f}\n\n`),
          close,
        });
        const ping = setInterval(() => write(": ping\n\n"), 25_000);
        cleanup = () => {
          stop();
          clearInterval(ping);
        };
        request.signal.addEventListener("abort", close);
        write("retry: 3000\n\n");
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (e) {
    return relayError(e);
  }
}

export async function POST(request: Request, ctx: Ctx) {
  const a = await args(request, ctx);
  if (a instanceof Response) return a;
  try {
    rateLimit(`relay-post:${networkOf(clientOf(request).ip)}`, 3_000, 60_000);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_FRAME) throw new RelayError("That frame is too big.", 413);
    const frame = await request.text();
    // One line of JSON: anything else would break the event stream it goes out on.
    if (!frame || frame.includes("\n") || frame.includes("\r")) throw new RelayError("Not a frame.", 400);
    deliver(a.room, a.as, frame);
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return relayError(e);
  }
}
