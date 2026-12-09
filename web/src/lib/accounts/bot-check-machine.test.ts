import { describe, expect, it } from "vitest";

import { botCheckToken, botCheckTransition, startBotCheck, type BotCheckEvent, type BotCheckState } from "./bot-check-machine";

const run = (events: BotCheckEvent[], from: BotCheckState = startBotCheck()) => events.reduce(botCheckTransition, from);

describe("bot check lifecycle", () => {
  it("gives the token once the widget passes, and none before", () => {
    expect(botCheckToken(startBotCheck())).toBeNull();
    expect(botCheckToken(run([{ type: "passed", attempt: 1, token: "tok" }]))).toBe("tok");
  });

  it("drops the token when it expires, so a submit can't send a dead one", () => {
    const s = run([{ type: "passed", attempt: 1, token: "tok" }, { type: "expired", attempt: 1 }]);
    expect(s).toEqual({ status: "waiting", attempt: 1 });
  });

  it("starts a new round after a submit used the token", () => {
    const s = run([{ type: "passed", attempt: 1, token: "tok" }, { type: "reset" }]);
    expect(s).toEqual({ status: "waiting", attempt: 2 });
    expect(botCheckToken(s)).toBeNull();
  });

  it("ignores a late callback from a round a reset replaced", () => {
    const s = run([{ type: "reset" }, { type: "passed", attempt: 1, token: "old" }]);
    expect(botCheckToken(s)).toBeNull();
  });

  it("ends a failed load in a state the page can explain, and Try again starts over", () => {
    const failed = run([{ type: "failed", attempt: 1, reason: "load" }]);
    expect(failed).toEqual({ status: "failed", attempt: 1, reason: "load" });
    expect(run([{ type: "reset" }], failed)).toEqual({ status: "waiting", attempt: 2 });
  });

  it("returns the same state for an event that doesn't apply", () => {
    const s = startBotCheck();
    expect(botCheckTransition(s, { type: "expired", attempt: 1 })).toBe(s);
  });
});
