import { describe, expect, it } from "vitest";

import { canStartChoice, noticeOpen, transition, type ChoiceEvent, type ChoiceState } from "./cloud-choice-machine";

// The Cloud choice's notice (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): nothing starts before
// Start, a double click starts once, and every exit ends in a state.

const source = { repo: "https://github.com/o/r", commit: "c".repeat(40), pushed: true };
const closed: ChoiceState = { status: "closed", attempt: 0 };

function play(events: ChoiceEvent[], from: ChoiceState = closed) {
  let s = from;
  const effects: string[] = [];
  for (const ev of events) {
    const r = transition(s, ev);
    s = r.state;
    effects.push(...r.effects.map((e) => e.type));
  }
  return { s, effects };
}

describe("the Cloud choice", () => {
  it("shows the notice before anything starts, then starts once on Start", () => {
    const { s, effects } = play([{ type: "open" }, { type: "loaded", attempt: 1, source }, { type: "start", repo: source.repo, commit: source.commit }, { type: "start", repo: source.repo, commit: source.commit }]);
    expect(s.status).toBe("starting");
    expect(effects).toEqual(["load", "start"]);
    expect(canStartChoice(s)).toBe(false);
  });

  it("can't start from the closed box or while the project is being read", () => {
    expect(transition(closed, { type: "start", repo: "x", commit: "y" }).effects).toEqual([]);
    const loading = transition(closed, { type: "open" }).state;
    expect(transition(loading, { type: "start", repo: "x", commit: "y" }).state).toBe(loading);
  });

  it.each<[string, ChoiceEvent, Partial<ChoiceState>]>([
    ["started", { type: "started", attempt: 1 }, { status: "closed" }],
    ["refused", { type: "start-failed", attempt: 1, error: "Over the cap." }, { status: "notice", error: "Over the cap." }],
  ])("ends a start that %s", (_why, ev, want) => {
    const { s } = play([{ type: "open" }, { type: "loaded", attempt: 1, source }, { type: "start", repo: source.repo, commit: source.commit }, ev]);
    expect(s).toMatchObject(want);
  });

  it("closes the notice, but not a start already asked for", () => {
    expect(play([{ type: "open" }, { type: "close" }]).s.status).toBe("closed");
    const starting = play([{ type: "open" }, { type: "loaded", attempt: 1, source }, { type: "start", repo: source.repo, commit: source.commit }]).s;
    expect(transition(starting, { type: "close" }).state).toBe(starting);
    expect(noticeOpen(starting)).toBe(true);
  });

  it("ignores what an earlier opening read or started", () => {
    const { s } = play([{ type: "open" }, { type: "close" }, { type: "open" }]);
    expect(transition(s, { type: "loaded", attempt: 1, source }).state).toBe(s);
    const notice = transition(s, { type: "loaded", attempt: 2, source: null }).state;
    expect(notice).toMatchObject({ status: "notice", source: null });
    expect(transition(notice, { type: "started", attempt: 1 }).state).toBe(notice);
  });
});
