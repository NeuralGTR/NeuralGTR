import { describe, expect, it } from "vitest";

import { pushBusy, pushLine, startPush, transition, type PushEvent, type PushState } from "./push-machine";

const run = (events: PushEvent[], from: PushState = startPush()) => {
  let s = from;
  const effects = [];
  for (const e of events) {
    const r = transition(s, e);
    s = r.state;
    effects.push(...r.effects);
  }
  return { s, effects };
};
const ok = (subscribed = false, permission: NotificationPermission = "default"): PushEvent => ({ type: "checked", support: "ok", permission, subscribed });

describe("phone notifications", () => {
  it.each([
    [
      "iOS before it's on the Home Screen",
      {
        type: "checked",
        support: "install",
        permission: "unknown",
        subscribed: false,
      },
      "unsupported",
    ],
    ["blocked in the browser", ok(false, "denied"), "denied"],
    ["subscribed and allowed", ok(true, "granted"), "on"],
    ["subscribed but permission since reset", ok(true, "default"), "off"],
    ["never asked", ok(), "off"],
  ] as const)("starts from what the browser says: %s", (_n, e, status) => {
    expect(run([e]).s.status).toBe(status);
  });

  it("turning on claims the work at once, so a second tap starts nothing", () => {
    const { s, effects } = run([ok(), { type: "enable" }, { type: "enable" }]);
    expect(s).toEqual({ status: "working", attempt: 1, goal: "on" });
    expect(effects).toEqual([{ type: "subscribe", attempt: 1 }]);
    expect(pushBusy(s)).toBe(true);
  });

  it("each exit of turning on ends in a state", () => {
    const started = run([ok(), { type: "enable" }]).s;
    expect(run([{ type: "done", attempt: 1, on: true }], started).s.status).toBe("on");
    expect(run([{ type: "denied", attempt: 1 }], started).s.status).toBe("denied");
    const failed = run([{ type: "failed", attempt: 1, error: "Your computer didn't answer." }], started).s;
    expect(failed).toEqual({
      status: "off",
      attempt: 1,
      error: "Your computer didn't answer.",
    });
    expect(pushLine(failed)).toBe("Your computer didn't answer.");
  });

  it("a late answer from an earlier attempt is ignored", () => {
    // Turned on (1), failed, tried again (2): attempt 1's late success must not count for attempt 2.
    const { s } = run([ok(), { type: "enable" }, { type: "failed", attempt: 1, error: "x" }, { type: "enable" }, { type: "done", attempt: 1, on: true }]);
    expect(s).toEqual({ status: "working", attempt: 2, goal: "on" });
  });

  it("a failed turn-off stays on, so it can be tried again", () => {
    const { s, effects } = run([ok(true, "granted"), { type: "disable" }, { type: "failed", attempt: 1, error: "timeout" }]);
    expect(effects).toEqual([{ type: "unsubscribe", attempt: 1 }]);
    expect(s.status).toBe("on");
    expect(run([{ type: "disable" }], s).effects).toEqual([{ type: "unsubscribe", attempt: 2 }]);
  });

  it("events that don't apply leave the same state", () => {
    const s = run([ok()]).s;
    for (const e of [ok(true, "granted"), { type: "disable" }, { type: "done", attempt: 0, on: true }] as PushEvent[]) expect(transition(s, e).state).toBe(s);
  });
});
