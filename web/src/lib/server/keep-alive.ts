import "server-only";

/**
 * Proxies in front of a hosted app close a reply that goes quiet: Heroku's router drops a request that sends no byte
 * in 30 s and one silent for 55 s after that, Cloudflare one silent for 100 s (docs/operations/hosting.md#cloudflare).
 * A hosted GPU waking from zero, or a model reading a long prompt, stays silent longer than that. So a streamed reply
 * gets an SSE comment after PING_MS of quiet; readers skip comments (lib/chat/sse.ts reads only `data:` lines).
 */
export const PING_MS = 15_000;

/**
 * How long a reply may wait for the model before the route answers anyway and keeps the line open (under 30 s). A
 * route that answers then sends a ping at once (PING): a response with no byte yet doesn't count for Heroku's router.
 */
export const ANSWER_MS = 20_000;

/** An SSE comment: keeps the line open, and readers skip it. */
export const PING = new TextEncoder().encode(": waiting\n\n");
const NL = 10;

/** `pending`'s value if it settles within `ms`, or null when it is still on its way. */
export async function within<T>(pending: Promise<T>, ms: number): Promise<{ value: T } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([pending.then((value) => ({ value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `stream` as it comes, plus a ping after every `pingMs` without a byte. A ping only goes between whole events,
 * never inside one that arrived in pieces.
 */
export function keepAlive(stream: ReadableStream<Uint8Array>, pingMs = PING_MS): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // True after a blank line (the end of an event), and at the start.
  let between = true;
  let last = NL;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (between) {
            try {
              controller.enqueue(PING);
            } catch {
              return; // closed or cancelled meanwhile
            }
          }
          arm();
        }, pingMs);
      };
      arm();
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value.length) continue;
            controller.enqueue(value);
            const before = value.length > 1 ? value[value.length - 2] : last;
            last = value[value.length - 1];
            between = before === NL && last === NL;
            arm();
          }
          controller.close();
        } catch (e) {
          try {
            controller.error(e);
          } catch {}
        } finally {
          clearTimeout(timer);
        }
      })();
    },
    cancel(reason) {
      clearTimeout(timer);
      return reader.cancel(reason);
    },
  });
}
