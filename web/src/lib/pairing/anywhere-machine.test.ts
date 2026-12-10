import { describe, expect, it } from "vitest";

import { idleLink, transition, type LinkEvent, type LinkState } from "./anywhere-machine";

const run = (events: LinkEvent[]) => {
  let s: LinkState = idleLink;
  let last = 0;
  const effects: string[] = [];
  for (const ev of events) {
    const r = transition(s, ev, last);
    s = r.state;
    if (s.status !== "idle") last = s.attempt;
    effects.push(r.effects.map((e) => e.type).join("+"));
  }
  return { s, effects };
};
const need: LinkEvent = { type: "need" };
const on = (type: "answered" | "dropped" | "timeout", attempt = 1): LinkEvent => ({ type, attempt });

describe("the link to a computer", () => {
  it.each([
    ["connects and goes live", [need, on("answered")], "live", ["open+wait", "ready"]],
    ["a second request waits for the same connection", [need, need], "connecting", ["open+wait", ""]],
    ["gives up on a computer that doesn't answer", [need, on("timeout")], "away", ["open+wait", "close+refuse"]],
    ["tries again on the next request", [need, on("timeout"), need], "connecting", ["open+wait", "close+refuse", "open+wait"]],
    ["a dropped stream cuts replies and waits again", [need, on("answered"), on("dropped")], "connecting", ["open+wait", "ready", "cut+wait"]],
    ["a late give-up doesn't end a live link", [need, on("answered"), on("timeout")], "live", ["open+wait", "ready", ""]],
    ["a restarted computer cuts what was asked before", [need, on("answered"), on("answered")], "live", ["open+wait", "ready", "cut"]],
    ["closes when unused", [need, on("answered"), { type: "release" }], "idle", ["open+wait", "ready", "close+cut+refuse"]],
    ["an answer from a closed connection is ignored", [need, { type: "release" }, need, on("answered", 1)], "connecting", ["open+wait", "close+cut+refuse", "open+wait", ""]],
  ] as [string, LinkEvent[], string, string[]][])("%s", (_n, events, status, effects) => {
    const r = run(events);
    expect(r.s.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });
});
