import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamHandlers } from "@/lib/chat/api-client";
import { cacheWarmer, warmBody } from "./cache-warm";
import { INITIAL, MAX_WARMS, WARM_WINDOW_MS, cacheLifetime, transition, type WarmEvent, type WarmState } from "./cache-warm-machine";

const TTL = 300_000;
const body = { model: "m", messages: [{ role: "system", content: "SYS" }, { role: "user", content: "hi" }], max_tokens: 8192 };

const run = (events: WarmEvent[], from: WarmState = INITIAL) =>
  events.reduce<{ state: WarmState; effects: unknown[] }>((acc, e) => transition(acc.state, e), { state: from, effects: [] });

describe("cache warming machine", () => {
  it("waits for 90% of the lifetime after the last real request, then sends the same body", () => {
    const a = run([{ type: "request-start" }, { type: "request-end", at: 1000, target: { body, ttl: TTL } }]);
    expect(a.state).toMatchObject({ status: "waiting", due: 1000 + 270_000 });
    expect(a.effects).toEqual([{ type: "schedule", at: 271_000 }]);
    const b = transition(a.state, { type: "due", at: 271_000, allowed: true });
    expect(b.effects).toEqual([{ type: "send", body, attempt: 1 }]);
  });

  it("never warms while a real request runs, and drops a keep-alive in flight when one starts", () => {
    const waiting = run([{ type: "request-start" }, { type: "request-end", at: 0, target: { body, ttl: TTL } }]).state;
    const warming = transition(waiting, { type: "due", at: 270_000, allowed: true }).state;
    const busy = transition(warming, { type: "request-start" });
    expect(busy.state).toEqual({ status: "busy", requests: 1 });
    expect(busy.effects).toContainEqual({ type: "abort" });
    // The dropped keep-alive's answer comes back later: ignored.
    expect(transition(busy.state, { type: "warm-done", attempt: 1, at: 1, input: 10, cached: 10 }).state).toBe(busy.state);
    // A due timer that fires while busy does nothing.
    expect(transition(busy.state, { type: "due", at: 1, allowed: true }).state).toBe(busy.state);
  });

  it("waits for every real request of a turn (subagents in parallel) and keeps the newest warmable one", () => {
    const s = run([
      { type: "request-start" },
      { type: "request-start" },
      { type: "request-end", at: 5, target: { body, ttl: TTL } },
      { type: "request-end", at: 9 }, // a subagent's request: not warmable
    ]);
    expect(s.state).toMatchObject({ status: "waiting", target: { lastReal: 5 } });
  });

  it("does nothing for a request that can't be warmed", () => {
    expect(run([{ type: "request-start" }, { type: "request-end", at: 1 }]).state).toEqual(INITIAL);
  });

  it("stops after a cache miss, a failure, the usage caps, and 30 minutes after the last real request", () => {
    const waiting = run([{ type: "request-start" }, { type: "request-end", at: 0, target: { body, ttl: TTL } }]).state;
    const warming = transition(waiting, { type: "due", at: 270_000, allowed: true }).state;
    expect(transition(warming, { type: "warm-done", attempt: 1, at: 1, input: 1000, cached: 100 }).state).toEqual({ status: "stopped", why: "miss" });
    expect(transition(warming, { type: "warm-failed", attempt: 1 }).state).toEqual({ status: "stopped", why: "failed" });
    expect(transition(waiting, { type: "due", at: 270_000, allowed: false }).state).toEqual({ status: "stopped", why: "limit" });
    expect(transition(waiting, { type: "due", at: WARM_WINDOW_MS, allowed: true }).state).toEqual({ status: "stopped", why: "window" });
  });

  it("a hit schedules the next keep-alive from its own time, and the count is capped", () => {
    let s: WarmState = run([{ type: "request-start" }, { type: "request-end", at: 0, target: { body, ttl: 60_000 } }]).state;
    let sends = 0;
    for (let i = 0; i < 40 && s.status === "waiting"; i++) {
      const due = s.due;
      const next = transition(s, { type: "due", at: due, allowed: true });
      if (next.state.status !== "warming") {
        s = next.state;
        break;
      }
      sends++;
      const done = transition(next.state, { type: "warm-done", attempt: next.state.attempt, at: due + 100, input: 100, cached: 100 });
      if (done.state.status === "waiting") expect(done.state.due).toBe(due + 100 + 54_000);
      s = done.state;
    }
    expect(sends).toBe(MAX_WARMS);
    expect(s).toEqual({ status: "stopped", why: "cap" });
  });

  it("a new real request after a stop starts over", () => {
    const s = run([{ type: "request-start" }, { type: "request-end", at: 7, target: { body, ttl: TTL } }], { status: "stopped", why: "miss" });
    expect(s.state).toMatchObject({ status: "waiting", target: { lastReal: 7, warms: 0 } });
  });

  it("warms only providers with a known lifetime, and never a request with thinking on", () => {
    expect(cacheLifetime({ id: "x", provider: { id: "p", kind: "anthropic", label: "A" } })).toBe(TTL);
    expect(cacheLifetime({ id: "x", provider: { id: "p", kind: "deepseek", label: "D" } })).toBeUndefined();
    expect(cacheLifetime({ id: "gtr" })).toBeUndefined();
    expect(warmBody(body)).toEqual({ ...body, max_tokens: 1 });
    expect(warmBody({ ...body, chat_template_kwargs: { enable_thinking: true } })).toBeNull();
  });
});

describe("cache warmer driver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A provider stand-in: answers each request with the given usage, and records what it was sent. */
  const provider = (usage: (n: number) => { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens: number } }) => {
    const sent: { body: Record<string, unknown>; signal: AbortSignal }[] = [];
    const complete = async (b: Record<string, unknown>, h: StreamHandlers, signal: AbortSignal) => {
      sent.push({ body: b, signal });
      h.onFinish("stop", { ...usage(sent.length), total_tokens: 0 }, []);
    };
    return { sent, complete };
  };
  const opts = (enabled = true) => ({ enabled: () => enabled, ttl: TTL, system: () => "SYS", allowed: () => true });
  const handlers: StreamHandlers = { onDelta: () => undefined, onFinish: () => undefined };

  it("sends the last request again with a one-token reply, and throws the reply away", async () => {
    const p = provider(() => ({ prompt_tokens: 1000, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 990 } }));
    const w = cacheWarmer();
    const finish = vi.fn();
    await w.wrap("s", p.complete, opts())(body, { ...handlers, onFinish: finish }, new AbortController().signal);
    expect(finish).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(269_999);
    expect(p.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(p.sent).toHaveLength(2);
    expect(p.sent[1].body).toEqual({ ...body, max_tokens: 1 });
    expect(finish).toHaveBeenCalledTimes(1); // the keep-alive's reply reaches no one
    expect(w.state("s").status).toBe("waiting");
    // Over 30 minutes: 6 keep-alives at most, then it stops.
    await vi.advanceTimersByTimeAsync(WARM_WINDOW_MS);
    expect(p.sent.length).toBe(1 + 6);
    expect(w.state("s")).toEqual({ status: "stopped", why: "window" });
    w.dispose();
  });

  it("is off unless the setting is on, and only for the main agent's requests", async () => {
    const p = provider(() => ({ prompt_tokens: 10, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 10 } }));
    const w = cacheWarmer();
    await w.wrap("off", p.complete, opts(false))(body, handlers, new AbortController().signal);
    const sub = { ...body, messages: [{ role: "system", content: "SUBAGENT" }] };
    await w.wrap("sub", p.complete, opts())(sub, handlers, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(WARM_WINDOW_MS);
    expect(p.sent).toHaveLength(2);
    w.dispose();
  });

  it("stops at the first miss, and when the provider sends no token count", async () => {
    const miss = provider((n) => ({ prompt_tokens: 1000, completion_tokens: 1, ...(n === 1 ? { prompt_tokens_details: { cached_tokens: 1000 } } : {}) }));
    const w = cacheWarmer();
    await w.wrap("s", miss.complete, opts())(body, handlers, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(WARM_WINDOW_MS);
    expect(miss.sent).toHaveLength(2);
    expect(w.state("s").status).toBe("stopped");
    w.dispose();
  });

  it("a keep-alive that hangs is given up", async () => {
    const sent: AbortSignal[] = [];
    let first = true;
    const complete = (_b: Record<string, unknown>, h: StreamHandlers, signal: AbortSignal) => {
      sent.push(signal);
      if (first) {
        first = false;
        h.onFinish("stop", { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, []);
        return Promise.resolve();
      }
      return new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    };
    const w = cacheWarmer();
    await w.wrap("s", complete, opts())(body, handlers, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(270_000 + 60_000);
    expect(sent[1].aborted).toBe(true);
    expect(w.state("s")).toEqual({ status: "stopped", why: "failed" });
    w.dispose();
  });

  it("a session deleted stops its timer", async () => {
    const p = provider(() => ({ prompt_tokens: 10, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 10 } }));
    const w = cacheWarmer();
    await w.wrap("s", p.complete, opts())(body, handlers, new AbortController().signal);
    w.forget("s");
    await vi.advanceTimersByTimeAsync(WARM_WINDOW_MS);
    expect(p.sent).toHaveLength(1);
  });
});
