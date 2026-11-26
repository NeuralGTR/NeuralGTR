import { describe, expect, it } from "vitest";

import { GOAL_ROUNDS, goalLine, goalTransition, parseVerdict, startGoal, type GoalEvent, type GoalState } from "./goal";

const go = (s: GoalState, ...events: GoalEvent[]) => events.reduce(goalTransition, s);
const ended = (progress = true): GoalEvent => ({ type: "turn-ended", end: "done", progress });
const verdict = (status: "done" | "continue" | "blocked", reason = "r"): GoalEvent => ({ type: "verdict", verdict: { status, reason, next: "" } });

describe("goal lifecycle", () => {
  it("checks after each turn and goes on until the check says it's met", () => {
    const s = go(startGoal("tests pass"), ended(), verdict("continue"), ended(), verdict("done", "All 40 tests pass."));
    expect(s).toEqual({ status: "done", objective: "tests pass", round: 2, reason: "All 40 tests pass." });
    expect(goalLine(s).tone).toBe("done");
  });

  it.each<[string, GoalEvent[], GoalState["status"]]>([
    ["blocked by the check", [ended(), verdict("blocked")], "blocked"],
    ["stopped mid-turn", [{ type: "turn-ended", end: "stopped", progress: true }], "stopped"],
    ["stopped while checking", [ended(), { type: "stop" }], "stopped"],
    ["a plan waits for the user", [{ type: "turn-ended", end: "plan", progress: false }], "waiting"],
    ["the turn failed", [{ type: "turn-ended", end: "error", progress: false }], "blocked"],
    ["the check failed", [ended(), { type: "check-failed", error: "down" }], "blocked"],
    ["two quiet turns in a row stall", [ended(false), verdict("continue"), ended(false)], "stalled"],
    ["progress resets the stall count", [ended(false), verdict("continue"), ended(true), verdict("continue"), ended(false)], "checking"],
  ])("ends or goes on: %s", (_name, events, status) => {
    expect(go(startGoal("g"), ...events).status).toBe(status);
  });

  it("stops after the round limit, and ignores events that don't apply", () => {
    const events = Array.from({ length: GOAL_ROUNDS }, () => [ended(), verdict("continue")]).flat();
    const s = go(startGoal("g"), ...events);
    expect(s).toMatchObject({ status: "limit", round: GOAL_ROUNDS });
    expect(goalTransition(s, ended())).toBe(s);
    const working = startGoal("g");
    expect(goalTransition(working, verdict("done"))).toBe(working);
  });
});

describe("goal check answers", () => {
  it.each<[string, ReturnType<typeof parseVerdict>]>([
    ['{"status": "continue", "reason": "2 tests fail", "next": "fix parse()"}', { status: "continue", reason: "2 tests fail", next: "fix parse()" }],
    ['Here you go:\n```json\n{"status":"DONE","reason":"ok"}\n```', { status: "done", reason: "ok", next: "" }],
    ["BLOCKED: needs an API key", { status: "blocked", reason: "needs an API key", next: "" }],
    ["I think it is probably fine", null],
    ['{"status": "maybe"}', null],
  ])("reads %j", (text, want) => {
    expect(parseVerdict(text)).toEqual(want);
  });
});
