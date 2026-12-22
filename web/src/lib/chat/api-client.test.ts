import { localConnectionId, setOwnSampling } from "@/lib/models/local-label";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIRST_BYTE_MS, LimitReached, MAX_RETRY_AFTER_MS, NETWORK_BUDGET_MS, retryWait, StreamCut, streamChat, streamCompletion, type Failure, type StreamHandlers } from "./api-client";
import { DEFAULT_SETTINGS } from "./conversation-store";

const status = (s: number, retryAfter: number | null = null, rateLimit = false): Failure => ({ kind: "status", status: s, retryAfter, rateLimit });
const network: Failure = { kind: "network", offline: false };

describe("retry policy", () => {
  // The waits are spread at random (jitter); at the top of the range they are the plain schedule.
  beforeEach(() => void vi.spyOn(Math, "random").mockReturnValue(0));
  afterEach(() => vi.restoreAllMocks());
  it("waits the time a rate limit names, but not for a daily limit or a quota", () => {
    expect(retryWait(status(429, 3000, true), 0)).toBe(3000);
    expect(retryWait(status(429, null, true), 0)).toBe(5000);
    expect(retryWait(status(429, 10 * 60_000, true), 0)).toBe(10 * 60_000);
    expect(retryWait(status(429, MAX_RETRY_AFTER_MS + 1, true), 0)).toBeNull();
    expect(retryWait(status(429, 3000, false), 0)).toBeNull();
    expect(retryWait(status(429, 3000, true), 8)).toBeNull();
  });
  it("backs off on busy servers, and shows other errors at once", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    expect([0, 1, 2, 3].map((a) => retryWait(status(503), a))).toEqual([1000, 2000, 4000, 8000]);
    expect(retryWait(status(503), 4)).toBeNull();
    expect(retryWait(status(529, 20_000), 0)).toBe(22_000);
    for (const s of [400, 401, 404, 413, 500]) expect(retryWait(status(s), 0)).toBeNull();
  });
  it("keeps trying a lost connection for up to an hour", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    expect(retryWait(network, 0)).toBe(1000);
    expect(retryWait(network, 20, 30 * 60_000)).toBe(30_000);
    expect(retryWait(network, 20, NETWORK_BUDGET_MS)).toBeNull();
  });
  it("spreads the waits so turned-away clients don't all come back at once, never below what the server asked", () => {
    expect([0, 1, 2, 3].map((a) => retryWait(status(503), a))).toEqual([500, 1000, 2000, 4000]);
    expect(retryWait(network, 20)).toBe(15_000);
    vi.spyOn(Math, "random").mockReturnValue(1);
    expect([0, 1, 2, 3].map((a) => retryWait(status(503), a))).toEqual([1000, 2000, 4000, 8000]);
    expect(retryWait(status(429, 3000, true), 0)).toBe(3300);
    expect(retryWait(status(529, 20_000), 0)).toBe(22_000);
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

describe("what a model on this computer is sent", () => {
  afterEach(() => vi.unstubAllGlobals());
  const local = `ext:${localConnectionId("mine")}:mine`;
  it.each([
    ["its own settings before the app's", { model: local }, { temperature: 0.1, max_tokens: 50 }],
    ["what was set for it in Settings first", { model: local, modelOptions: { [local]: { temperature: 1 } } }, { temperature: 1, max_tokens: 50 }],
    ["not to keep a private chat", { model: local, noStore: true }, { store: false }],
    ["nothing of it for another model", { model: "other", noStore: true }, { temperature: DEFAULT_SETTINGS.temperature, store: undefined }],
  ])("is %s", async (_name, settings, sent) => {
    setOwnSampling({ mine: { temperature: 0.1, maxTokens: 50 } });
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => sse({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }));
    vi.stubGlobal("fetch", fetch);
    await streamChat([], { ...DEFAULT_SETTINGS, ...settings }, { onDelta: () => undefined, onFinish: () => undefined }, new AbortController().signal);
    const body = JSON.parse(String(fetch.mock.calls.at(-1)![1].body)) as Record<string, unknown>;
    expect(Object.fromEntries(Object.keys(sent).map((k) => [k, body[k]]))).toEqual(sent);
  });
});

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

  it("goes on where a background reply broke off, with the tool call it was writing, instead of starting over", async () => {
    vi.useFakeTimers();
    const ev = (e: unknown) => `data: ${JSON.stringify(e)}\n\n`;
    const first = [ev({ choices: [{ delta: { content: "Let me " }, finish_reason: null }] }), ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "web_", arguments: '{"q' } }] }, finish_reason: null }] })];
    // The connection breaks halfway through the next event: those bytes aren't counted, so they come again.
    const partial = ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "search", arguments: '":"x"}' } }] }, finish_reason: "tool_calls" }] });
    const sent = first.join("");
    const bytes = new TextEncoder().encode(sent).length;
    const urls: string[] = [];
    let pulls = 0;
    const fetch = vi.fn(async (url: string) => {
      urls.push(url);
      if (url === "/api/chat")
        return new Response(
          // Sends the bytes, then breaks on the next read (an error in start would drop what was queued).
          new ReadableStream({
            pull(c) {
              if (pulls++) return c.error(new TypeError("network error"));
              c.enqueue(new TextEncoder().encode(sent + partial.slice(0, 20)));
            },
          }),
          { status: 200 },
        );
      return new Response(partial + ev({ usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }) + "data: [DONE]\n\n", { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    let text = "";
    let restarts = 0;
    let finished: Parameters<StreamHandlers["onFinish"]> | null = null;
    const h: StreamHandlers = { onDelta: (t) => (text += t), onFinish: (...a) => (finished = a), onRestart: () => restarts++ };
    const done = streamChat([], DEFAULT_SETTINGS, h, new AbortController().signal, { reply_id: "0f8e2c1a-1111-4222-8333-944455556666" });
    await vi.runAllTimersAsync();
    await done;
    expect(urls).toEqual(["/api/chat", `/api/chat/replies/0f8e2c1a-1111-4222-8333-944455556666?from=${bytes}`]);
    expect(restarts).toBe(0);
    expect(text).toBe("Let me ");
    expect(finished![2]).toEqual([{ id: "c1", name: "web_search", arguments: '{"q":"x"}' }]);
    expect(finished![1]).toMatchObject({ total_tokens: 8 });
  });

  it("starts a background reply over when the server no longer has it", async () => {
    vi.useFakeTimers();
    const answers = [broken(), new Response(JSON.stringify({ error: "gone" }), { status: 404 }), sse({ choices: [{ delta: { content: "whole" }, finish_reason: "stop" }] })];
    vi.stubGlobal("fetch", vi.fn(async () => answers.shift()!));
    let text = "";
    const h: StreamHandlers = { onDelta: (t) => (text += t), onFinish: () => undefined, onRestart: () => (text = "") };
    const done = streamChat([], DEFAULT_SETTINGS, h, new AbortController().signal, { reply_id: "0f8e2c1a-1111-4222-8333-944455556666" });
    await vi.runAllTimersAsync();
    await done;
    expect(text).toBe("whole");
  });

  it("hands a reply cut off after it started back to a caller that continues it, instead of sending it again", async () => {
    vi.useFakeTimers();
    // Sends a piece, then breaks on the next read (an error right away would drop the queued piece).
    const fetch = vi.fn(async () => {
      let pulls = 0;
      return new Response(
        new ReadableStream({
          pull(c) {
            if (pulls++) return c.error(new TypeError("network error"));
            c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "half" }, finish_reason: null }] })}\n\n`));
          },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetch);
    let text = "";
    let restarts = 0;
    const h: StreamHandlers = { onDelta: (t) => (text += t), onFinish: () => undefined, onRestart: () => restarts++, keepPartial: true };
    const done = streamCompletion({}, h, new AbortController().signal);
    const caught = done.catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    const e = await caught;
    expect(e).toBeInstanceOf(StreamCut);
    expect((e as StreamCut).note).toBe("The connection dropped mid-reply.");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(text).toBe("half");
    expect(restarts).toBe(0);
  });

  it("shows a request error at once", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "bad request" }), { status: 400 }));
    await expect(streamCompletion({}, { onDelta: () => undefined, onFinish: () => undefined }, new AbortController().signal)).rejects.toThrow("bad request");
  });

  // A used-up allowance names a wait far past what the app waits for: scripts are told it was a limit (ngtr's
  // `limited`), not a failure, while any other error stays a plain one.
  it("reports a limit it won't wait for as LimitReached, and other errors as plain errors", async () => {
    const allowance = "You've used the guest allowance of model time on NeuralGTR's hosted models.";
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: allowance, rateLimit: true }), { status: 429, headers: { "Retry-After": String(5 * 3600) } }));
    const e = await streamCompletion({}, { onDelta: () => undefined, onFinish: () => undefined }, new AbortController().signal).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LimitReached);
    expect((e as LimitReached).message).toBe(allowance);
    expect((e as LimitReached).retryAfter).toBe(5 * 3600 * 1000);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "bad request" }), { status: 400 }));
    const plain = await streamCompletion({}, { onDelta: () => undefined, onFinish: () => undefined }, new AbortController().signal).catch((x: unknown) => x);
    expect(plain).not.toBeInstanceOf(LimitReached);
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
