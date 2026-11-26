import { describe, expect, it } from "vitest";

import { idle, transition, type PairEvent, type PairState } from "./pair-machine";

const run = (events: (PairEvent | ((s: PairState) => PairEvent))[]) => {
  let s: PairState = idle;
  const effects: string[] = [];
  for (const e of events) {
    const r = transition(s, typeof e === "function" ? e(s) : e);
    s = r.state;
    effects.push(...r.effects.map((x) => x.type));
  }
  return { s, effects };
};

const attempt = (s: PairState) => ("attempt" in s ? s.attempt : -1);
const link = (s: PairState): PairEvent => ({ type: "link", attempt: attempt(s), link: "https://r.test/pair#x", expiresAt: 1 });

describe("pairing a phone", () => {
  it.each([
    // [what happens, events, status, effects]
    ["a link shows as a code", [{ type: "start" }, link], "showing", ["ask"]],
    ["a phone joining ends it", [{ type: "start" }, link, { type: "paired", name: "iPhone" }], "paired", ["ask"]],
    ["the host refusing says why", [{ type: "start" }, (s: PairState) => ({ type: "failed", attempt: attempt(s), error: "No relay." })], "failed", ["ask"]],
    ["the code expiring cancels it", [{ type: "start" }, link, (s: PairState) => ({ type: "expired", attempt: attempt(s) })], "failed", ["ask", "cancel"]],
    ["closing while it shows cancels it", [{ type: "start" }, link, { type: "close" }], "idle", ["ask", "cancel"]],
    ["saving the pairing failing says why", [{ type: "start" }, link, { type: "paired-failed", error: "No keychain." }], "failed", ["ask"]],
    ["a second click doesn't ask again", [{ type: "start" }, { type: "start" }], "starting", ["ask"]],
    ["a pairing nobody asked for is ignored", [{ type: "paired", name: "x" }], "idle", []],
  ] as const)("%s", (_n, events, status, effects) => {
    const r = run([...events] as (PairEvent | ((s: PairState) => PairEvent))[]);
    expect(r.s.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });

  it("ignores a link from an earlier attempt", () => {
    const first = run([{ type: "start" }]).s;
    const closed = transition(first, { type: "close" }).state;
    const second = transition(closed, { type: "start" }).state;
    expect(transition(second, { type: "link", attempt: attempt(first), link: "old", expiresAt: 1 }).state).toBe(second);
  });
});
