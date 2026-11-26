import { describe, expect, it } from "vitest";

import { BUCKET_MS, WEEK_MS, WINDOW_MS, blockingMeter, meter, modelMs, percentUsed, rateLimitHeaders, untilText } from "./allowance";

const MIN = 60_000;

describe("modelMs", () => {
  it("charges the server's own timing of the reply", () => {
    expect(modelMs({ prompt_tokens: 5000, completion_tokens: 200, timings: { prompt_ms: 800.4, predicted_ms: 6000 } })).toBe(6800);
  });
  it("estimates from tokens without timings, and cached prompt tokens are free", () => {
    // 2000 fresh prompt tokens at 1000/s + 60 reply tokens at 30/s = 2 s + 2 s.
    expect(modelMs({ prompt_tokens: 2000, completion_tokens: 60 })).toBe(4000);
    expect(modelMs({ prompt_tokens: 12000, completion_tokens: 60, cached_tokens: 10000 })).toBe(4000);
    expect(modelMs({ prompt_tokens: 10, completion_tokens: 0, cached_tokens: 50 })).toBe(0);
  });
});

describe("meter", () => {
  const now = 1_000 * BUCKET_MS;
  it("counts only spend inside the window", () => {
    const buckets = [
      { bucket: now - WINDOW_MS - BUCKET_MS, ms: 99 * MIN },
      { bucket: now - 2 * BUCKET_MS, ms: 3 * MIN },
    ];
    expect(meter(buckets, now, WINDOW_MS, 10 * MIN)).toEqual({ limitMs: 10 * MIN, usedMs: 3 * MIN, resetsAt: null });
  });
  it("frees up once the oldest buckets leave the window", () => {
    const first = now - 4 * 60 * MIN;
    const buckets = [
      { bucket: first, ms: 6 * MIN },
      { bucket: now - BUCKET_MS, ms: 5 * MIN },
    ];
    const m = meter(buckets, now, WINDOW_MS, 10 * MIN);
    expect(m.usedMs).toBe(11 * MIN);
    // Dropping the first bucket leaves 5 min, under 10: free when it leaves the window.
    expect(m.resetsAt).toBe(first + BUCKET_MS + WINDOW_MS);
    expect(percentUsed(m)).toBe(100);
  });
});

describe("blockingMeter", () => {
  const full = (resetsAt: number) => ({ limitMs: 1, usedMs: 1, resetsAt });
  it("is null with room, and the later reset when both are full", () => {
    expect(blockingMeter({ window: { limitMs: 2, usedMs: 1, resetsAt: null }, week: null })).toBeNull();
    expect(blockingMeter({ window: full(10), week: full(50) })?.which).toBe("week");
    expect(blockingMeter({ window: full(90), week: full(50) })?.which).toBe("window");
  });
});

describe("rateLimitHeaders", () => {
  it("names each limit that is on, in seconds of model time", () => {
    const now = 0;
    const h = rateLimitHeaders({ window: { limitMs: 30 * MIN, usedMs: 10 * MIN, resetsAt: null }, week: { limitMs: 120 * MIN, usedMs: 120 * MIN, resetsAt: 3600_000 } }, now);
    expect(h["RateLimit-Policy"]).toBe(`"5h";q=1800;w=${WINDOW_MS / 1000}, "week";q=7200;w=${WEEK_MS / 1000}`);
    expect(h.RateLimit).toBe(`"5h";r=1200;t=${WINDOW_MS / 1000}, "week";r=0;t=3600`);
    expect(rateLimitHeaders({ window: null, week: null }, now)).toEqual({});
  });
});

describe("untilText", () => {
  it("reads as plain time", () => {
    expect(untilText(12 * MIN, 0)).toBe("in 12 min");
    expect(untilText(125 * MIN, 0)).toBe("in 2 h 5 min");
    expect(untilText(3 * 24 * 60 * MIN, 0)).toBe("in 3 days");
  });
});
