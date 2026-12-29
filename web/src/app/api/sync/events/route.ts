import { rateLimit, userHandler } from "@/lib/server/accounts/http";
import { subscribeSync, type SyncEvent } from "@/lib/server/sync/events";

/**
 * The account's changes as they happen, as server-sent events (`data: SyncEvent`; docs/product/sync.md#how-it-syncs):
 * each device keeps one open and pulls when another device wrote something. Nothing but the kind of change and the
 * revision goes out. The browser's EventSource reconnects by itself; the minute's poll still runs, so a missed notice
 * only waits for it.
 */
export const GET = userHandler(async ({ request, user }) => {
  rateLimit(`sync-events:${user.id}`, 120, 60_000);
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
      const unsubscribe = subscribeSync(user.id, (e: SyncEvent) => write(`data: ${JSON.stringify(e)}\n\n`));
      // A comment line now and then keeps proxies from closing an idle stream.
      const ping = setInterval(() => write(": ping\n\n"), 25_000);
      cleanup = () => {
        unsubscribe();
        clearInterval(ping);
      };
      request.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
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
