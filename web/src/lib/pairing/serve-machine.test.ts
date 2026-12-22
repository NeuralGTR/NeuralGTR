import { describe, expect, it } from "vitest";

import { gate, served, servedBy, startGate, startServed, type GateEvent, type GateState, type ServedEvent, type ServedState } from "./serve-machine";

const run = <S, E, F>(step: (s: S, e: E) => { state: S; effects: F[] }, s: S, events: E[]) =>
  events.reduce((a, e) => { const r = step(a.state, e); return { state: r.state, effects: r.effects }; }, { state: s, effects: [] as F[] });
const start = { type: "start", token: null, code: null, open: false, removed: false } as const;
const g = (...events: GateEvent[]) => run(gate, startGate(), events);
const c = (...events: ServedEvent[]) => run(served, startServed(), events);

describe("the gate of ngtr serve", () => {
  it.each<[string, GateEvent[], Partial<GateState>, string[]]>([
    ["asks for a code", [start], { status: "unpaired", why: null } as never, []],
    ["trades the link's code", [{ ...start, code: "A" }], { status: "pairing" }, ["trade"]],
    ["keeps the token, then goes to Code", [{ ...start, code: "A" }, { type: "traded", attempt: 1, token: "t" }], { status: "leaving" }, ["keep", "go"]],
    ["says a code was wrong", [{ ...start, code: "A" }, { type: "not-traded", attempt: 1, why: "code" }], { status: "unpaired", why: "code" } as never, []],
    ["checks a browser that has a token before the link's used code", [{ ...start, token: "t", code: "A" }], { status: "checking", open: true } as never, ["ask"]],
    ["shows which computer it is", [{ ...start, token: "t" }, { type: "known", attempt: 1, token: "t", name: "box" }], { status: "paired", name: "box" } as never, []],
    ["forgets a token the server doesn't know", [{ ...start, token: "t" }, { type: "unknown", attempt: 1 }], { status: "unpaired", why: "removed" } as never, ["drop"]],
    ["keeps the token when nobody answers", [{ ...start, token: "t" }, { type: "no-answer", attempt: 1, token: "t" }], { status: "unreachable", token: "t" } as never, []],
    ["tells the server when it leaves", [{ ...start, token: "t" }, { type: "known", attempt: 1, token: "t", name: "b" }, { type: "forget" }], { status: "unpaired", why: null } as never, ["drop"]],
    ["doesn't loop with Code after being put out", [{ ...start, token: "t", removed: true }], { status: "unpaired", why: "removed" } as never, ["drop"]],
    ["ignores an answer to an older question", [{ ...start, code: "A" }, { type: "not-traded", attempt: 1, why: "code" }, { type: "traded", attempt: 1, token: "t" }], { status: "unpaired" }, []],
  ])("%s", (_n, events, state, effects) => {
    const r = g(...events);
    expect(r.state).toMatchObject(state);
    expect(r.effects.map((e) => e.type)).toEqual(effects);
  });
});

describe("Code on ngtr serve", () => {
  const connect: ServedEvent[] = [{ type: "start", token: "t" }, { type: "live", attempt: 1 }];
  const ready: ServedEvent[] = [...connect, { type: "platform", attempt: 1, platform: "linux" }];
  it("works once it is connected and knows the computer", () => {
    expect(c(...connect).effects).toEqual([{ type: "ask-platform", attempt: 1 }]);
    expect(servedBy(c(...connect).state)).toBeNull();
    expect(servedBy(c(...ready).state)).toEqual({ attempt: 1, platform: "linux" });
  });
  it("keeps the workspace through a drop, and ends it when put out", () => {
    const lost = c(...ready, { type: "lost", attempt: 1 });
    expect(servedBy(lost.state)).not.toBeNull();
    expect((lost.state as ServedState & { lost: boolean }).lost).toBe(true);
    const out = served(lost.state, { type: "refused", attempt: 1 });
    expect(out.state).toMatchObject({ status: "out", removed: true });
    expect(servedBy(out.state)).toBeNull();
    expect(c({ type: "start", token: null }).state).toMatchObject({ status: "out", removed: false });
  });
});
