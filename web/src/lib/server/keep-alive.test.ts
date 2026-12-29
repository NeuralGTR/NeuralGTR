import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readReply } from "@/lib/chat/sse";
import { keepAlive, within } from "@/lib/server/keep-alive";

const encoder = new TextEncoder();

/** A model stream whose pieces the test sends by hand. */
function source() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  return { stream, send: (text: string) => controller.enqueue(encoder.encode(text)), end: () => controller.close() };
}

async function collect(stream: ReadableStream<Uint8Array>, run: () => Promise<void>): Promise<string> {
  const chunks: string[] = [];
  const reader = stream.getReader();
  const reading = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      chunks.push(new TextDecoder().decode(value));
    }
  })();
  await run();
  await reading;
  return chunks.join("");
}

const delta = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`;

describe("keepAlive (a quiet reply survives Heroku's and Cloudflare's idle limits)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends a comment after each quiet spell while the model hasn't started", async () => {
    const src = source();
    const out = await collect(keepAlive(src.stream, 15_000), async () => {
      await vi.advanceTimersByTimeAsync(31_000);
      src.send(delta("Hi"));
      src.end();
    });
    expect(out).toBe(`: waiting\n\n: waiting\n\n${delta("Hi")}`);
  });

  it("never puts a comment inside an event that arrives in pieces", async () => {
    const src = source();
    const event = delta("split");
    const out = await collect(keepAlive(src.stream, 15_000), async () => {
      src.send(event.slice(0, 10));
      await vi.advanceTimersByTimeAsync(40_000);
      src.send(event.slice(10));
      await vi.advanceTimersByTimeAsync(16_000);
      src.end();
    });
    expect(out).toBe(`${event}: waiting\n\n`);
  });

  it("reads back as the same reply in the chat's reader", async () => {
    const src = source();
    const text: string[] = [];
    const reading = readReply(keepAlive(src.stream, 15_000) as ReadableStream<Uint8Array<ArrayBuffer>>, {
      onDelta: (t) => text.push(t),
      onFinish: () => {},
    });
    await vi.advanceTimersByTimeAsync(20_000);
    src.send(delta("Hello"));
    await vi.advanceTimersByTimeAsync(20_000);
    src.send(delta(" there"));
    src.end();
    await reading;
    expect(text.join("")).toBe("Hello there");
  });

  it("stops pinging once the reader cancels", async () => {
    const src = source();
    const stream = keepAlive(src.stream, 15_000);
    await stream.cancel();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("within", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("gives the value when it comes in time", async () => {
    await expect(within(Promise.resolve("ok"), 20_000)).resolves.toEqual({ value: "ok" });
  });

  it("gives null when it is late, and the value is still there afterwards", async () => {
    let resolve!: (v: string) => void;
    const pending = new Promise<string>((r) => (resolve = r));
    const first = within(pending, 20_000);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(first).resolves.toBeNull();
    resolve("later");
    await expect(pending).resolves.toBe("later");
  });
});
