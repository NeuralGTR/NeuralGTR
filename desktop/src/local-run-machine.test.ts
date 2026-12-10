import { describe, expect, it } from "vitest";

import { NONE, idle, loaded, makeRoom, transition, type RunEvent, type Runs } from "./local-run-machine";

const run = (events: RunEvent[], from: Runs = NONE) => events.reduce(transition, from);
const load = (id: string, need = 5, at = 0, attempt = 1): RunEvent[] => [{ type: "load", id, attempt, need, at }, { type: "ready", id, attempt, at }];

describe("loaded models", () => {
  it("goes from loading to ready to gone", () => {
    const s = run(load("a"));
    expect(loaded(s, "a")).toBe(true);
    const stopping = run([{ type: "stop", id: "a" }], s);
    expect(loaded(stopping, "a")).toBe(false);
    expect(run([{ type: "exited", id: "a", attempt: 1 }], stopping)).toEqual({});
  });
  it("ignores an earlier process's late news", () => {
    const s = run(load("a", 5, 0, 2));
    expect(run([{ type: "exited", id: "a", attempt: 1 }, { type: "done", id: "a", attempt: 1, at: 9 }, { type: "ready", id: "a", attempt: 1, at: 9 }], s)).toBe(s);
  });
  it("is idle once nobody has asked it anything for a while, never while it answers", () => {
    const asked = run([{ type: "request", id: "a", at: 100 }], run(load("a")));
    expect(idle(asked, 10_000, 1000)).toEqual([]);
    const answered = run([{ type: "done", id: "a", attempt: 1, at: 5000 }], asked);
    expect(idle(answered, 5999, 1000)).toEqual([]);
    expect(idle(answered, 6000, 1000)).toEqual(["a"]);
    expect(idle(answered, 1e12, 0)).toEqual([]); // kept loaded
  });
});

describe("making room", () => {
  const two = run([...load("old", 5, 1), ...load("new", 3, 2)]);
  it.each<[string, Runs, number, ReturnType<typeof makeRoom>]>([
    ["keeps every model while there is memory", two, 2, { stop: [], busy: [] }],
    ["stops the longest unused first, and no more than it takes", two, 6, { stop: ["old"], busy: [] }],
    ["stops all for a model that needs all", two, 10, { stop: ["old", "new"], busy: [] }],
    ["loads one too big for the budget once nothing else is loaded", two, 50, { stop: ["old", "new"], busy: [] }],
    ["passes over one that is answering", run([{ type: "request", id: "old", at: 3 }], two), 5, { stop: ["new"], busy: [] }],
    ["waits for one that is answering when it is in the way, and stops nothing for it", run([{ type: "request", id: "old", at: 3 }], two), 8, { stop: [], busy: ["old"] }],
  ])("%s", (_name, s, need, want) => expect(makeRoom(s, need, 10)).toEqual(want));
});
