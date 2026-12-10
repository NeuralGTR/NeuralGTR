import { afterEach, expect, it, vi } from "vitest";

import { connectRelay } from "./relay-client";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// A locked phone or a computer that slept: the stream never says it ended, it just goes quiet.
it("opens a stream that went quiet again, and keeps one that still gets pings", async () => {
  vi.useFakeTimers();
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => new Response(new ReadableStream<Uint8Array>({ start: (c) => (streams.push(c), init.signal!.addEventListener("abort", () => c.error(new Error("aborted")))) as unknown as void })));
  const states: string[] = [];
  const link = connectRelay({ origin: "https://r.test", room: "x", as: "phone", onFrame: () => {}, onOnline: () => {}, onState: (s) => states.push(s) });
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(25_000);
    streams[0].enqueue(new TextEncoder().encode(": ping\n\n"));
  }
  expect(streams).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(65_000);
  expect(streams).toHaveLength(2);
  expect(states.at(-1)).toBe("online");
  link.close();
});
