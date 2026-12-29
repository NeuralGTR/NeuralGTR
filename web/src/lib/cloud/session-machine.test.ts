import { describe, expect, it } from "vitest";

import type { RunInfo } from "./cloud-machine";
import { canStart, canStop, transition, type CloudSessionEvent, type CloudSessionState } from "./session-machine";

// A Code session's cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): every exit, and the
// results of an older attempt ignored.

const source = { repo: "https://github.com/o/r", commit: "c".repeat(40) };
const run = (o: Partial<RunInfo> = {}): RunInfo => ({ id: "run_abcdefghijklmnop", state: "running", createdAt: 1, expiresAt: 1_800_001, chargedMicros: null, cleanedAt: null, ...o });

function play(events: CloudSessionEvent[], from: CloudSessionState | null = null) {
  let s = from;
  const effects: string[] = [];
  for (const ev of events) {
    const r = transition(s, ev);
    s = r.state;
    effects.push(...r.effects.map((e) => e.type));
  }
  return { s, effects };
}

describe("a session's cloud computer", () => {
  it("starts, connects, and is stopped and deleted", () => {
    const { s, effects } = play([
      { type: "start", source },
      { type: "started", attempt: 1, run: run() },
      { type: "link", attempt: 1, state: "connected" },
      { type: "stop" },
      { type: "stopped", attempt: 1, run: run({ cleanedAt: 5 }) },
    ]);
    expect(s).toMatchObject({ status: "ended", why: "stopped", cleaned: true, error: null });
    expect(effects).toEqual(["start", "close-link", "stop"]);
    expect(canStart(s)).toBe(true);
    expect(canStop(s)).toBe(false);
  });

  it("claims the start at once: a second start while one runs does nothing", () => {
    const first = transition(null, { type: "start", source });
    const second = transition(first.state, { type: "start", source });
    expect(second.state).toBe(first.state);
    expect(second.effects).toEqual([]);
  });

  it.each<[string, CloudSessionEvent[], Partial<CloudSessionState>]>([
    ["a start the broker refused", [{ type: "start-failed", attempt: 1, error: "Over the cap." }], { status: "ended", why: "failed", error: "Over the cap.", runId: null }],
    ["its time running out", [{ type: "started", attempt: 1, run: run() }, { type: "expired", attempt: 1 }, { type: "stopped", attempt: 1, run: run({ cleanedAt: 9 }) }], { status: "ended", why: "expired", cleaned: true }],
    ["a worker that isn't the run's", [{ type: "started", attempt: 1, run: run() }, { type: "link", attempt: 1, state: "refused" }, { type: "stopped", attempt: 1, run: run({ cleanedAt: 9 }) }], { status: "ended", why: "refused" }],
    ["a stop that didn't reach the service", [{ type: "started", attempt: 1, run: run() }, { type: "stop" }, { type: "stop-failed", attempt: 1, error: "offline" }], { status: "ended", cleaned: false, error: "offline" }],
    ["a deletion not confirmed yet", [{ type: "started", attempt: 1, run: run() }, { type: "stop" }, { type: "stopped", attempt: 1, run: run() }], { status: "ended", cleaned: false, error: null }],
  ])("ends on %s", (_why, events, want) => {
    expect(play([{ type: "start", source }, ...events]).s).toMatchObject(want);
  });

  it("asks again to delete one whose deletion wasn't confirmed, and only then", () => {
    const { s } = play([{ type: "start", source }, { type: "started", attempt: 1, run: run() }, { type: "stop" }, { type: "stop-failed", attempt: 1, error: "x" }]);
    expect(canStop(s)).toBe(true);
    const again = transition(s, { type: "stop" });
    expect(again.state).toMatchObject({ status: "stopping", attempt: 2, runId: run().id });
    expect(again.effects).toEqual([{ type: "stop", attempt: 2, runId: run().id }]);
  });

  it("ignores results of an older attempt", () => {
    const { s } = play([{ type: "start", source }, { type: "start-failed", attempt: 1, error: "x" }, { type: "start", source }]);
    for (const ev of [
      { type: "started", attempt: 1, run: run() },
      { type: "start-failed", attempt: 1, error: "late" },
      { type: "link", attempt: 1, state: "connected" },
      { type: "expired", attempt: 1 },
    ] satisfies CloudSessionEvent[])
      expect(transition(s, ev).state).toBe(s);
  });

  it("has nothing to stop or expire before it starts", () => {
    for (const ev of [{ type: "stop" }, { type: "expired", attempt: 0 }, { type: "link", attempt: 0, state: "connected" }] satisfies CloudSessionEvent[])
      expect(transition(null, ev)).toEqual({ state: null, effects: [] });
  });
});
