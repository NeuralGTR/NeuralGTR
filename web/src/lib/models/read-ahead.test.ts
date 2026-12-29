import { afterEach, describe, expect, it } from "vitest";

import { forgetRead, IDLE, readAhead, readAheadEnded, readAheadState, readingOf, transition, type ReadAheadEvent } from "./read-ahead";

const start = (attempt: number, text = "a", model = "m"): ReadAheadEvent => ({ type: "start", model, text, attempt });
const play = (...events: ReadAheadEvent[]) => events.reduce(transition, IDLE);

describe("reading ahead, the lifecycle", () => {
  it("reads once: the same text again changes nothing, another text or model starts over", () => {
    const reading = play(start(1), { type: "progress", attempt: 1, share: 0.4 });
    expect(readingOf(reading, "m")).toEqual({ share: 0.4 });
    expect(transition(reading, start(2))).toBe(reading);
    const read = transition(reading, { type: "done", attempt: 1 });
    expect(read).toEqual({ status: "read", model: "m", text: "a" });
    expect(readingOf(read, "m")).toBeNull();
    expect(transition(read, start(3))).toBe(read);
    expect(transition(read, start(3, "b"))).toMatchObject({ status: "reading", text: "b" });
    expect(transition(read, start(3, "a", "other"))).toMatchObject({ status: "reading", model: "other" });
  });
  it("isn't ready from the moment it is loaded, unless nothing is read after all", () => {
    const planned = play({ type: "plan", model: "m" });
    expect(readingOf(planned, "m")).toEqual({ share: null });
    expect(transition(planned, start(1))).toMatchObject({ status: "reading", attempt: 1 });
    expect(transition(planned, { type: "unplan" })).toEqual(IDLE);
    const read = play(start(1), { type: "done", attempt: 1 });
    expect(transition(read, { type: "plan", model: "m" })).toBe(read);
    expect(transition(play(start(1)), { type: "unplan" })).toMatchObject({ status: "reading" });
  });
  it("ignores what an earlier attempt says, and can be tried again after a failure or an unload", () => {
    const second = play(start(1), start(2, "b"));
    for (const e of [{ type: "progress", attempt: 1, share: 1 }, { type: "done", attempt: 1 }, { type: "failed", attempt: 1 }] as ReadAheadEvent[]) expect(transition(second, e)).toBe(second);
    expect(transition(second, { type: "failed", attempt: 2 })).toEqual(IDLE);
    expect(play(start(1), { type: "done", attempt: 1 }, { type: "forget" })).toEqual(IDLE);
  });
});

describe("a message while the model reads ahead", () => {
  afterEach(forgetRead);
  const reading = (model = "m") => {
    let end = () => {};
    let share: (n: number) => void = () => {};
    let signal: AbortSignal | undefined;
    readAhead(model, "text", (onShare, s) => {
      share = onShare;
      signal = s;
      return new Promise((resolve) => (end = resolve));
    });
    return { end: () => end(), share: (n: number) => share(n), aborted: () => signal!.aborted };
  };

  it("waits for it to end and passes on how far it is", async () => {
    const r = reading();
    r.share(0.2);
    const shares: number[] = [];
    let sent = false;
    const wait = readAheadEnded("m", new AbortController().signal, (s) => shares.push(s)).then(() => (sent = true));
    r.share(0.7);
    await Promise.resolve();
    expect([shares, sent, r.aborted()]).toEqual([[0.2, 0.7], false, false]);
    r.end();
    await wait;
    expect(readAheadState().status).toBe("read");
  });
  it("stops waiting when the message is stopped, and stops reading for another model", async () => {
    const r = reading();
    const message = new AbortController();
    const wait = readAheadEnded("m", message.signal, () => {});
    message.abort();
    await wait;
    expect(r.aborted()).toBe(false);
    await readAheadEnded("other", new AbortController().signal, () => {});
    expect([r.aborted(), readAheadState().status]).toEqual([true, "idle"]);
  });
});
