import { describe, expect, it } from "vitest";

import { startPhone, statusLine, transition, type PhoneEvent, type PhoneState } from "./phone-machine";

const run = (events: PhoneEvent[]) => {
  let s: PhoneState = startPhone();
  const effects: string[] = [];
  for (const ev of events) {
    const r = transition(s, ev);
    s = r.state;
    effects.push(...r.effects.map((e) => e.type));
  }
  return { s, effects };
};

const start = (over: Partial<Extract<PhoneEvent, { type: "start" }>> = {}): PhoneEvent => ({ type: "start", secure: true, link: false, kept: false, ...over });

describe("the phone page", () => {
  it.each([
    // [what happens, events, status, effects]
    ["plain HTTP can't pair", [start({ secure: false, link: true })], "insecure", []],
    ["no link and nothing kept asks to scan", [start()], "unpaired", []],
    ["a link joins, then connects", [start({ link: true }), { type: "joined", attempt: 1, code: null }], "waiting", ["join", "connect"]],
    ["a kept pairing connects", [start({ kept: true })], "waiting", ["connect"]],
    ["the computer answering makes it live", [start({ kept: true }), { type: "live", attempt: 1 }], "live", ["connect"]],
    [
      "a dropped stream waits again",
      [start({ kept: true }), { type: "live", attempt: 1 }, { type: "relay", attempt: 1, state: "offline" }],
      "waiting",
      ["connect"],
    ],
    ["a failed join says why", [start({ link: true }), { type: "failed", attempt: 1, error: "Scan again." }], "unpaired", ["join", "disconnect"]],
    ["forgetting clears what is kept", [start({ kept: true }), { type: "forget" }], "unpaired", ["connect", "disconnect", "clear"]],
  ] as const)("%s", (_n, events, status, effects) => {
    const r = run([...events]);
    expect(r.s.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });

  it("ignores results of an attempt that isn't current", () => {
    const joining = run([start({ link: true })]).s;
    expect(transition(joining, { type: "joined", attempt: 9, code: null }).state).toBe(joining);
    const waiting = run([start({ kept: true })]).s;
    expect(transition(waiting, { type: "live", attempt: 0 }).state).toBe(waiting);
    expect(transition(waiting, { type: "relay", attempt: 0, state: "off" }).state).toBe(waiting);
  });

  it("says what is wrong while waiting", () => {
    const s = run([start({ kept: true }), { type: "relay", attempt: 1, state: "off" }]).s;
    expect(statusLine(s)).toMatch(/doesn't run the phone relay/);
    expect(statusLine(run([start({ link: true }), { type: "failed", attempt: 1, error: "Scan again." }]).s)).toBe("Scan again.");
  });

  it("after asking through the account, shows the code until the computer answers", () => {
    const asked = run([start({ link: true }), { type: "joined", attempt: 1, code: "123 456" }]).s;
    expect(statusLine(asked)).toMatch(/Allow this browser on your computer.*123 456/);
    const live = run([start({ link: true }), { type: "joined", attempt: 1, code: "123 456" }, { type: "live", attempt: 2 }]).s;
    expect(live.status).toBe("live");
    // Dropping later is an ordinary wait, not a new request.
    expect(statusLine(transition(live, { type: "relay", attempt: 2, state: "connecting" }).state)).not.toMatch(/123 456/);
  });
});
