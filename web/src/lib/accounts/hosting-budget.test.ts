import { describe, expect, it } from "vitest";

import { BOOT_MS, SCALEDOWN_MS, billedByTime, cover, dollars, gpuMicros } from "./hosting-budget";

const S = SCALEDOWN_MS;

/** Replays requests (start, end) on one server the way lib/server/hosting-budget.ts does: at the start, then at the end. */
function replay(requests: [number, number][]): number {
  let until: number | undefined;
  let total = 0;
  for (const [start, end] of requests) {
    for (const [from, to] of [
      [start, start + S],
      [start, end + S],
    ]) {
      const c = cover(until, from, to);
      total += c.ms;
      until = c.awakeUntil;
    }
  }
  return total;
}

describe("the GPU's awake time", () => {
  it.each([
    ["one short reply from cold: start, the reply, the idle tail", [[0, 10_000]], BOOT_MS + 10_000 + S],
    ["a second reply while it's awake adds only the extra tail", [[0, 10_000], [60_000, 70_000]], BOOT_MS + 70_000 + S],
    ["a reply after it went to sleep pays the start again", [[0, 10_000], [10_000 + S + 1, 20_000 + S]], 2 * BOOT_MS + 2 * (10_000 + S) - 1],
    ["a reply longer than the tail is counted whole", [[0, 600_000]], BOOT_MS + 600_000 + S],
    ["two replies at once are counted once", [[0, 100_000], [10_000, 50_000]], BOOT_MS + 100_000 + S],
  ] as [string, [number, number][], number][])("%s", (_, requests, ms) => {
    expect(replay(requests)).toBe(ms);
  });

  it("charges nothing for an empty or backwards span", () => {
    expect(cover(undefined, 10, 10).ms).toBe(0);
    expect(cover(5, 10, 3)).toEqual({ ms: 0, awakeUntil: 5 });
  });
});

describe("which servers are billed and what it costs", () => {
  it.each([
    ["https://ws--neuralgtr-gpu.modal.run", true],
    ["https://ws--neuralgtr-gemma.modal.run/v1", true],
    ["http://127.0.0.1:8090", false],
    ["https://models.example.com", false],
    ["not a url", false],
  ])("%s → %s", (url, billed) => expect(billedByTime(url)).toBe(billed));

  it("prices GPU time by the hour, rounding up", () => {
    expect(gpuMicros(3_600_000, 1_300_000)).toBe(1_300_000);
    expect(gpuMicros(1, 1_300_000)).toBe(1);
    expect(gpuMicros(-5, 1_300_000)).toBe(0);
  });

  it.each([
    [undefined, 23_000_000],
    ["", 23_000_000],
    ["10", 10_000_000],
    ["0", 0],
    ["off", null],
    ["OFF", null],
    ["ten dollars", 23_000_000],
    ["-4", 23_000_000],
  ])("the setting %j is %j", (raw, micros) => expect(dollars(raw, 23)).toBe(micros));
});
