import { beforeEach, describe, expect, it } from "vitest";

import { follow, replyRunning, resetReplies, startReply, stopReply, validReplyId } from "@/lib/server/replies";

const enc = new TextEncoder();
const dec = new TextDecoder();
const ID = "0f8e2c1a-1111-4222-8333-944455556666";

/** A source the test writes to, ending when `end` is called or the stopper aborts. */
function source(stop: AbortController) {
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
  stop.signal.addEventListener("abort", () => ctl.error(new Error("stopped")));
  return { stream, write: (s: string) => ctl.enqueue(enc.encode(s)), end: () => ctl.close() };
}

async function readAll(stream: ReadableStream<Uint8Array>) {
  let out = "";
  const reader = stream.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return out;
    out += dec.decode(value);
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("background replies", () => {
  beforeEach(resetReplies);

  it("runs on after the browser leaves, and a later tab gets it from the start", async () => {
    const stop = new AbortController();
    const src = source(stop);
    expect(startReply(ID, null, src.stream, stop)).toBe(true);
    const first = follow(ID, null)!.getReader();
    src.write("a");
    await tick();
    await first.cancel(); // the tab closed
    src.write("b");
    await tick();
    expect(replyRunning(ID)).toBe(true);
    const later = readAll(follow(ID, null)!);
    src.write("c");
    src.end();
    expect(await later).toBe("abc");
    expect(replyRunning(ID)).toBe(false);
    // A tab that comes back after the end still gets the whole reply.
    expect(await readAll(follow(ID, null)!)).toBe("abc");
  });

  it("only the stop button ends it, and only for its owner", async () => {
    const stop = new AbortController();
    const src = source(stop);
    startReply(ID, "user-1", src.stream, stop);
    src.write("partial");
    await tick();
    expect(follow(ID, "user-2")).toBeNull();
    expect(stopReply(ID, "user-2")).toBe(false);
    expect(stopReply(ID, "user-1")).toBe(true);
    expect(stop.signal.aborted).toBe(true);
    expect(await readAll(follow(ID, "user-1")!)).toBe("partial");
  });

  it("checks ids", () => {
    expect(validReplyId(ID)).toBe(true);
    expect(validReplyId("../etc")).toBe(false);
    expect(validReplyId(42)).toBe(false);
    expect(follow("0f8e2c1a-0000-4000-8000-000000000000", null)).toBeNull();
  });
});
