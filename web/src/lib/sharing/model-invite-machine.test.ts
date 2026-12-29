import { describe, expect, it } from "vitest";

import { idleInvite, pendingToken, transition, type InviteEvent, type InviteState } from "./model-invite-machine";
import type { ModelShareInvite } from "./model-shares";

// docs/product/sharing.md#shared-models: opening an invite link, signing in on the way, and joining on the person's yes.
const invite: ModelShareInvite = {
  id: "abc123",
  name: "Family models",
  owner: "Dana",
  provider: null,
  models: ["qwen"],
  perDay: 50,
  joined: false,
};

function run(events: InviteEvent[], from: InviteState = idleInvite) {
  let s = from;
  const effects = [];
  for (const ev of events) {
    const r = transition(s, ev);
    s = r.state;
    effects.push(...r.effects);
  }
  return { s, effects };
}
const attemptOf = (s: InviteState) => ("attempt" in s ? s.attempt : -1);

describe("an invite link", () => {
  it("shows what it offers, then joins on the yes", () => {
    let { s } = run([{ type: "open", token: "t".repeat(40) }]);
    s = transition(s, {
      type: "previewed",
      attempt: attemptOf(s),
      invite,
    }).state;
    expect(s).toMatchObject({ status: "ready", invite });
    const j = transition(s, { type: "join" });
    expect(j.effects).toEqual([{ type: "join", attempt: attemptOf(j.state), token: "t".repeat(40) }]);
    // A second click while joining starts nothing more.
    expect(transition(j.state, { type: "join" }).effects).toEqual([]);
    expect(
      transition(j.state, {
        type: "joined",
        attempt: attemptOf(j.state),
        name: "Family models",
      }).state,
    ).toEqual({ status: "joined", name: "Family models" });
  });

  it("asks to sign in, keeping the token for after", () => {
    const { s } = run([{ type: "open", token: "tok" }]);
    const next = transition(s, {
      type: "failed",
      attempt: attemptOf(s),
      status: 401,
      error: "Sign in first",
    }).state;
    expect(next).toEqual({ status: "sign-in", token: "tok" });
    expect(pendingToken(next)).toBe("tok");
  });

  it("goes straight to joined for someone already in it", () => {
    const { s } = run([{ type: "open", token: "tok" }]);
    expect(
      transition(s, {
        type: "previewed",
        attempt: attemptOf(s),
        invite: { ...invite, joined: true },
      }).state.status,
    ).toBe("joined");
  });

  it("says so without a link, and ignores a stale answer", () => {
    expect(run([{ type: "open", token: null }]).s.status).toBe("no-link");
    const { s } = run([{ type: "open", token: "tok" }]);
    expect(transition(s, { type: "previewed", attempt: attemptOf(s) + 99, invite }).state).toBe(s);
  });

  it("starts over on another link opened in the same tab, ignoring the first one's answer", () => {
    const first = run([{ type: "open", token: "a".repeat(40) }]).s;
    for (const before of [first, { status: "no-link" } as InviteState, transition(first, { type: "failed", attempt: attemptOf(first), status: 404, error: "x" }).state]) {
      const r = transition(before, { type: "open", token: "b".repeat(40) });
      expect(r.effects).toEqual([{ type: "preview", attempt: attemptOf(r.state), token: "b".repeat(40) }]);
      expect(transition(r.state, { type: "previewed", attempt: attemptOf(first), invite }).state).toBe(r.state);
    }
    // A fragment that went away isn't a new link.
    expect(transition(first, { type: "open", token: null }).state).toBe(first);
  });

  it("shows a refused join's words", () => {
    let { s } = run([{ type: "open", token: "tok" }]);
    s = transition(s, {
      type: "previewed",
      attempt: attemptOf(s),
      invite,
    }).state;
    s = transition(s, { type: "join" }).state;
    expect(
      transition(s, {
        type: "failed",
        attempt: attemptOf(s),
        status: 409,
        error: "This share is full.",
      }).state,
    ).toEqual({ status: "failed", error: "This share is full." });
  });
});
