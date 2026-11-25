import { afterEach, describe, expect, it, vi } from "vitest";

import { FIRST_BYTE_MS, MAX_RETRY_AFTER_MS, NETWORK_BUDGET_MS, retryWait, streamCompletion, type Failure, type StreamHandlers } from "./api-client";

const status = (s: number, retryAfter: number | null = null, rateLimit = false): Failure => ({ kind: "status", status: s, retryAfter, rateLimit });
const network: Failure = { kind: "network", offline: false };

describe("retry policy", () => {
  it("waits the time a rate limit names, but not for a daily limit or a quota", () => {
    expect(retryWait(status(429, 3000, true), 0)).toBe(3000);
    expect(retryWait(status(429, null, true), 0)).toBe(5000);
    expect(retryWait(status(429, 10 * 60_000, true), 0)).toBe(10 * 60_000);
    expect(retryWait(status(429, MAX_RETRY_AFTER_MS + 1, true), 0)).toBeNull();
    expect(retryWait(status(429, 3000, false), 0)).toBeNull();
    expect(retryWait(status(429, 3000, true), 8)).toBeNull();
  });
  it("backs off on busy servers, and shows other errors at once", () => {
    expect([0, 1, 2, 3].map((a) => retryWait(status(503), a))).toEqual([1000, 2000, 4000, 8000]);
    expect(retryWait(status(503), 4)).toBeNull();
    expect(retryWait(status(529, 20_000), 0)).toBe(20_000);
    for (const s of [400, 401, 404, 413, 500]) expect(retryWait(status(s), 0)).toBeNull();
  });
  it("keeps trying a lost connection for up to an hour", () => {
    expect(retryWait(network, 0)).toBe(1000);
    expect(retryWait(network, 20, 30 * 60_000)).toBe(30_000);
    expect(retryWait(network, 20, NETWORK_BUDGET_MS)).toBeNull();
  });
});

const sse = (...events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200 });

/** A reply body that sends some text, then breaks like a dropped connection. */
const broken = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "half" }, finish_reason: null }] })}\n\n`));
        c.error(new TypeError("network error"));
      },
    }),
    { status: 200 },
  );

describe("sending a reply again", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("starts over after the connection drops mid-reply, and after a busy server", async () => {
    vi.useFakeTimers();
    const answers = [broken(), new Response(JSON.stringify({ error: "busy" }), { status: 503 }), sse({ choices: [{ delta: { content: "whole" }, finish_reason: "stop" }] })];
    const fetch = vi.fn(async () => answers.shift()!);
    vi.stubGlobal("fetch", fetch);
    let text = "";
    const notes: (string | null)[] = [];
    const h: StreamHandlers = {
      onDelta: (t) => (text += t),
      onFinish: () => undefined,
      onRestart: () => (text = ""),
      onRetry: (n) => notes.push(n),
    };
    const done = streamCompletion({ model: "m", messages: [] }, h, new AbortController().signal);
    await vi.runAllTimersAsync();
    await done;
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(text).toBe("whole");
    expect(notes.filter(Boolean)).toHaveLength(2);
  });

  it("shows a request error at once", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "bad request" }), { status: 400 }));
    await expect(streamCompletion({}, { onDelta: () => undefined, onFinish: () => undefined }, new AbortController().signal)).rejects.toThrow("bad request");
  });
});

/** A reply body that never sends anything (a hung request). */
const hung = (signal?: AbortSignal | null) =>
  new Response(
    new ReadableStream({
      start(c) {
        signal?.addEventListener("abort", () => c.error(signal.reason), { once: true });
      },
    }),
    { status: 200 },
  );

describe("a hung request", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const handlers = (notes: (string | null)[]): StreamHandlers & { text: () => string } => {
    let text = "";
    return {
      onDelta: (t) => (text += t),
      onFinish: () => undefined,
      onRestart: () => (text = ""),
      onRetry: (n) => notes.push(n),
      text: () => text,
    };
  };

  it("is sent again after FIRST_BYTE_MS with no answer, and the second answer is used", async () => {
    vi.useFakeTimers();
    const answers: ((s?: AbortSignal | null) => Response)[] = [hung, () => sse({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })];
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => answers.shift()!(init?.signal));
    vi.stubGlobal("fetch", fetch);
    const notes: (string | null)[] = [];
    const h = handlers(notes);
    const done = streamCompletion({ model: "m", messages: [] }, h, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(FIRST_BYTE_MS - 1000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    await done;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(h.text()).toBe("ok");
    expect(notes[0]).toBe("The model stopped answering. Trying again…");
  });

  it("gives up after two retries with a plain error", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => hung(init?.signal));
    vi.stubGlobal("fetch", fetch);
    const done = streamCompletion({ model: "m", messages: [] }, handlers([]), new AbortController().signal);
    const result = expect(done).rejects.toThrow("stopped answering");
    await vi.runAllTimersAsync();
    await result;
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("is not retried when the user stops it", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => hung(init?.signal));
    vi.stubGlobal("fetch", fetch);
    const ctl = new AbortController();
    const done = streamCompletion({ model: "m", messages: [] }, handlers([]), ctl.signal);
    const result = expect(done).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(1000);
    ctl.abort();
    await result;
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("table: retryWait for stalls", () => {
    expect([1, 2, 3].map((count) => retryWait({ kind: "stalled", count }, 0))).toEqual([1000, 1000, null]);
  });
});
