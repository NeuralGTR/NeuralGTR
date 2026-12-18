import { describe, expect, it } from "vitest";

import { canCall, canStop, deletionConfirmed, transition, type CloudEvent, type CloudState, type RunInfo } from "./cloud-machine";

// The New cloud computer screen's lifecycle (lib/cloud/cloud-machine.ts), replayed as the driver sends events.

const run = (o: Partial<RunInfo> = {}): RunInfo => ({ id: "run_aaaaaaaaaaaaaaaa", state: "running", createdAt: 0, expiresAt: 1_800_000, chargedMicros: null, cleanedAt: null, ...o });
const copy = { repo: "https://github.com/example/project", commit: "a".repeat(40) };

function play(events: CloudEvent[], from: CloudState = { status: "loading" }) {
  let s = from;
  const effects = [];
  for (const ev of events) {
    const r = transition(s, ev);
    s = r.state;
    effects.push(...r.effects);
  }
  return { s, effects };
}

const loaded: CloudEvent = { type: "loaded", provider: "Test provider", relay: true, minutes: 30, runs: [] };

describe("the cloud computer screen", () => {
  it("shows nothing where it isn't offered, and why it can't start where it can't", () => {
    expect(play([{ type: "not-offered" }]).s).toEqual({ status: "off" });
    expect(play([{ ...loaded, provider: null }]).s).toEqual({ status: "unavailable", reason: "provider" });
    expect(play([{ ...loaded, relay: false }]).s).toEqual({ status: "unavailable", reason: "relay" });
    expect(play([{ type: "load-failed", error: "x" }]).s.status).toBe("unavailable");
  });

  it("starts, connects, runs a tool, stops and confirms the deletion", () => {
    const { s, effects } = play([
      loaded,
      { type: "start", copy },
      { type: "started", attempt: 1, run: run() },
      { type: "link", attempt: 1, state: "connected" },
      { type: "call", id: 1, tool: "git_status" },
      { type: "called", attempt: 1, id: 1, outcome: { tool: "git_status", ok: true, output: "clean", cut: false } },
      { type: "stop" },
      { type: "stopped", attempt: 1, run: run({ state: "ended", cleanedAt: 5 }) },
    ]);
    expect(effects).toEqual([
      { type: "start", attempt: 1, copy },
      { type: "call", attempt: 1, id: 1, tool: "git_status" },
      { type: "close-link", attempt: 1 },
      { type: "stop", attempt: 1, runId: "run_aaaaaaaaaaaaaaaa" },
    ]);
    expect(deletionConfirmed(s)).toBe(true);
  });

  it("claims the start at once: a second click starts nothing", () => {
    const { effects } = play([loaded, { type: "start", copy }, { type: "start", copy }]);
    expect(effects.filter((e) => e.type === "start")).toHaveLength(1);
  });

  it("goes back to the form with the error when the start fails, and closes the link", () => {
    const { s, effects } = play([loaded, { type: "start", copy }, { type: "start-failed", attempt: 1, error: "over the cap" }]);
    expect(s).toMatchObject({ status: "idle", error: "over the cap" });
    expect(effects.at(-1)).toEqual({ type: "close-link", attempt: 1 });
  });

  it("ignores a stale attempt's results", () => {
    const live = play([loaded, { type: "start", copy }, { type: "start-failed", attempt: 1, error: "x" }, { type: "start", copy }]).s;
    expect(transition(live, { type: "started", attempt: 1, run: run() }).state).toBe(live);
    const s = play([{ type: "started", attempt: 2, run: run() }], live).s;
    expect(transition(s, { type: "link", attempt: 1, state: "connected" }).state).toBe(s);
    expect(transition(s, { type: "called", attempt: 2, id: 9, outcome: { tool: "git_status", ok: false, error: "x" } }).state).toBe(s);
  });

  it("runs no tool before the worker proved it's the run's, or after it was refused, and one at a time", () => {
    const s = play([loaded, { type: "start", copy }, { type: "started", attempt: 1, run: run() }]).s;
    expect(canCall(s)).toBe(false);
    expect(transition(s, { type: "call", id: 1, tool: "git_status" }).effects).toEqual([]);
    const refused = transition(s, { type: "link", attempt: 1, state: "refused" }).state;
    expect(transition(refused, { type: "call", id: 1, tool: "git_status" }).effects).toEqual([]);
    const busy = play([{ type: "link", attempt: 1, state: "connected" }, { type: "call", id: 1, tool: "list_dir" }], s).s;
    expect(canCall(busy)).toBe(false);
    expect(transition(busy, { type: "call", id: 2, tool: "git_status" }).effects).toEqual([]);
  });

  it("offers Stop and delete for a run left open from before, and no new start until it's gone", () => {
    const s = play([{ ...loaded, runs: [run(), run({ id: "run_old", state: "ended", cleanedAt: 1 })] }]).s;
    expect(s).toMatchObject({ status: "idle", open: { id: "run_aaaaaaaaaaaaaaaa" } });
    expect(canStop(s)).toBe(true);
    expect(transition(s, { type: "start", copy }).state).toBe(s);
    const { effects } = play([{ type: "stop" }], s);
    expect(effects).toEqual([{ type: "stop", attempt: 1, runId: "run_aaaaaaaaaaaaaaaa" }]);
  });

  it("keeps the run open after a stop whose cleanup isn't confirmed or that failed", () => {
    const live = play([loaded, { type: "start", copy }, { type: "started", attempt: 1, run: run() }, { type: "stop" }]).s;
    const pending = play([{ type: "stopped", attempt: 1, run: run({ state: "stopping" }) }, { type: "again" }], live).s;
    expect(pending).toMatchObject({ status: "idle", open: { state: "stopping" } });
    const failed = play([{ type: "stop-failed", attempt: 1, error: "offline" }], live).s;
    expect(failed).toMatchObject({ status: "stopped", error: "offline" });
    expect(deletionConfirmed(failed)).toBe(false);
  });
});
