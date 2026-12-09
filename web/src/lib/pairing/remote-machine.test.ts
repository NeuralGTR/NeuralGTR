import { describe, expect, it } from "vitest";

import { startRemote, transition, type RemoteEvent, type RemoteState } from "./remote-machine";

const run = (events: RemoteEvent[], from: RemoteState = startRemote()) =>
  events.reduce<{ state: RemoteState; effects: string[] }>(
    (acc, ev) => {
      const r = transition(acc.state, ev);
      return { state: r.state, effects: [...acc.effects, ...r.effects.map((e) => e.type)] };
    },
    { state: from, effects: [] },
  );

const ready: RemoteEvent[] = [{ type: "live", link: 1 }, { type: "checked", attempt: 1, platform: "darwin" }];

describe("a browser working in a paired computer's Code", () => {
  it.each<[string, RemoteEvent[], RemoteState["status"], string[]]>([
    ["full access: the workspace attaches", ready, "ready", ["check", "attach"]],
    ["watch or steer only: no workspace", [{ type: "live", link: 1 }, { type: "refused", attempt: 1 }], "limited", ["check"]],
    // The bug: every relay hiccup detached the workspace, showed the synced list, and opened a new chat when it came back.
    ["the relay drops: the workspace stays attached", [...ready, { type: "lost" }], "reconnecting", ["check", "attach"]],
    ["the same connection comes back: no new check, no re-attach", [...ready, { type: "lost" }, { type: "live", link: 1 }], "ready", ["check", "attach"]],
    ["a new connection: detach, then check it", [...ready, { type: "lost" }, { type: "live", link: 2 }], "checking", ["check", "attach", "detach", "check"]],
    ["the pairing is gone: detached", [...ready, { type: "gone" }], "off", ["check", "attach", "detach"]],
    ["dropped while checking: a late answer is ignored", [{ type: "live", link: 1 }, { type: "lost" }, { type: "checked", attempt: 1, platform: "darwin" }], "off", ["check"]],
    ["back again: a new check, the old answer ignored", [{ type: "live", link: 1 }, { type: "lost" }, { type: "live", link: 1 }, { type: "checked", attempt: 1, platform: "x" }], "checking", ["check", "check"]],
    ["a failed check can be retried", [{ type: "live", link: 1 }, { type: "check-failed", attempt: 1, error: "timeout" }, { type: "retry" }], "checking", ["check", "check"]],
  ])("%s", (_n, events, status, effects) => {
    const r = run(events);
    expect(r.state.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });

  it("an event that doesn't apply returns the same state", () => {
    const s = startRemote();
    expect(transition(s, { type: "lost" }).state).toBe(s);
    const live = run(ready).state;
    expect(transition(live, { type: "live", link: 1 }).state).toBe(live);
  });
});
