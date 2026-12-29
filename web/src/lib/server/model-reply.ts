import "server-only";

import { ANSWER_MS, keepAlive, PING, within } from "./keep-alive";

export type ModelReply =
  | { ok: true; body: ReadableStream<Uint8Array>; type: string }
  | { ok: false; error: string; status: number; retryAfter: string | null };

/**
 * A model server's reply, passed on behind a proxy with an idle limit (lib/server/keep-alive.ts). `pending` is the
 * model call (null: the server couldn't be reached). A streamed reply that hasn't started by ANSWER_MS (a GPU waking
 * up) is answered now, with a ping at once (a proxy that has seen no byte by 30 s ends the request), and kept open
 * with pings until the model answers; its errors then come as an error event.
 * `meter` wraps the model's stream (usage, loop guard); `release` runs when a reply that never streamed ends.
 * Used by the chat route and the hosted-models endpoint (app/api/hosted).
 */
export async function modelReply(
  pending: Promise<Response | null>,
  opts: {
    streamed: boolean;
    signal: AbortSignal;
    meter: (stream: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>;
    release: () => void;
    unreachable: string;
  },
): Promise<ModelReply> {
  const { signal, meter, release, unreachable } = opts;
  const first = opts.streamed ? await within(pending, ANSWER_MS) : { value: await pending };
  if (first) {
    const upstream = first.value;
    if (!upstream) return { ok: false, error: unreachable, status: 502, retryAfter: null };
    if (!upstream.ok || !upstream.body) {
      return { ok: false, error: await upstream.text(), status: upstream.status || 502, retryAfter: upstream.headers.get("Retry-After") };
    }
    return { ok: true, body: keepAlive(meter(upstream.body)), type: upstream.headers.get("Content-Type") ?? "text/event-stream" };
  }
  const encoder = new TextEncoder();
  const late = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(PING);
      const upstream = await pending;
      try {
        if (!upstream || !upstream.ok || !upstream.body) {
          release();
          const error = !upstream ? unreachable : (await upstream.text()) || `Model server returned ${upstream.status}`;
          if (!signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error })}\n\n`));
          return controller.close();
        }
        const reader = meter(upstream.body).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
        controller.close();
      } catch {
        // Client went away mid-stream.
        try {
          controller.close();
        } catch {}
      }
    },
    cancel: release,
  });
  return { ok: true, body: keepAlive(late), type: "text/event-stream" };
}
