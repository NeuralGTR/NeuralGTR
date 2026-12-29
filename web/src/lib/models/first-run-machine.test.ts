import { describe, expect, it } from "vitest";

import { FIRST_RUN_IDLE, firstRunBusy, firstRunError, firstRunTransition, type FirstRunEvent, type FirstRunState } from "./first-run-machine";
import type { FirstRun } from "./local-models";

const get: FirstRun = { kind: "get", repo: "unsloth/Qwen3-8B-GGUF", name: "Qwen3 8B", size: 5e9 };
const run = (events: FirstRunEvent[], from: FirstRunState = FIRST_RUN_IDLE) => events.reduce(firstRunTransition, from);

describe("first run on this computer", () => {
  it.each<[string, FirstRunEvent[], FirstRunState]>([
    ["works after a click", [{ type: "start", attempt: 1, pick: get }], { status: "working", attempt: 1, pick: get }],
    ["ends idle when the model runs", [{ type: "start", attempt: 1, pick: get }, { type: "done", attempt: 1 }], FIRST_RUN_IDLE],
    [
      "keeps a failure to show",
      [{ type: "start", attempt: 1, pick: get }, { type: "failed", attempt: 1, error: "offline" }],
      { status: "failed", attempt: 1, error: "offline" },
    ],
    [
      "tries again from a failure",
      [{ type: "start", attempt: 1, pick: get }, { type: "failed", attempt: 1, error: "offline" }, { type: "start", attempt: 2, pick: get }],
      { status: "working", attempt: 2, pick: get },
    ],
    ["ignores a second click while working", [{ type: "start", attempt: 1, pick: get }, { type: "start", attempt: 2, pick: get }], { status: "working", attempt: 1, pick: get }],
    [
      "ignores a result from an earlier attempt",
      [{ type: "start", attempt: 1, pick: get }, { type: "failed", attempt: 1, error: "x" }, { type: "start", attempt: 2, pick: get }, { type: "done", attempt: 1 }],
      { status: "working", attempt: 2, pick: get },
    ],
    ["ignores a result with nothing running", [{ type: "done", attempt: 1 }], FIRST_RUN_IDLE],
  ])("%s", (_name, events, want) => expect(run(events)).toEqual(want));

  it("returns the same state for an event that doesn't apply", () => {
    expect(firstRunTransition(FIRST_RUN_IDLE, { type: "failed", attempt: 3, error: "x" })).toBe(FIRST_RUN_IDLE);
  });

  it("tells the card what to show", () => {
    const failed = run([{ type: "start", attempt: 1, pick: get }, { type: "failed", attempt: 1, error: "offline" }]);
    expect([firstRunBusy(failed), firstRunError(failed)]).toEqual([false, "offline"]);
    expect(firstRunBusy(run([{ type: "start", attempt: 1, pick: get }]))).toBe(true);
  });
});
