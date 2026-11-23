import { rateLimit, userRoute } from "@/lib/server/accounts/http";
import { subscribe } from "@/lib/server/sharing/events";
import { getShared, isMember } from "@/lib/server/sharing/store";
import type { SharedEvent } from "@/lib/sharing/types";

type P = { id: string };

/**
 * Live updates for one shared chat as server-sent events (`data: SharedEvent`). The browser's
 * EventSource reconnects by itself and then loads the chat again for anything it missed. A
 * member who is removed (or leaves) gets `removed` and the stream closes.
 */
export const GET = userRoute<P>(({ request, user }, { id }) => {
  rateLimit(`share-events:${user.id}`, 120, 60_000);
  getShared(id, user); // 404 / 410 unless you are in the chat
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
      const send = (e: SharedEvent) => write(`data: ${JSON.stringify(e)}\n\n`);
      const close = () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      const unsubscribe = subscribe(id, (e) => {
        if (e.type === "removed") {
          send(e);
          return close();
        }
        if (e.type === "members" && !isMember(id, user.id)) {
          send({ type: "removed", reason: "" });
          return close();
        }
        send(e);
      });
      // A comment line now and then keeps proxies from closing an idle stream.
      const ping = setInterval(() => write(": ping\n\n"), 25_000);
      cleanup = () => {
        unsubscribe();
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
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
});
