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

describe("a browser working in a paired computer's Code", () => {
  it.each<[string, RemoteEvent[], RemoteState["status"], string[]]>([
    ["full access: the workspace attaches", [{ type: "live" }, { type: "checked", attempt: 1, platform: "darwin" }], "ready", ["check", "attach"]],
    ["watch or steer only: no workspace", [{ type: "live" }, { type: "refused", attempt: 1 }], "limited", ["check"]],
    ["the computer drops: detached", [{ type: "live" }, { type: "checked", attempt: 1, platform: "darwin" }, { type: "lost" }], "off", ["check", "attach", "detach"]],
    ["dropped while checking: a late answer is ignored", [{ type: "live" }, { type: "lost" }, { type: "checked", attempt: 1, platform: "darwin" }], "off", ["check"]],
    ["back again: a new check, the old answer ignored", [{ type: "live" }, { type: "lost" }, { type: "live" }, { type: "checked", attempt: 1, platform: "x" }], "checking", ["check", "check"]],
    ["a failed check can be retried", [{ type: "live" }, { type: "check-failed", attempt: 1, error: "timeout" }, { type: "retry" }], "checking", ["check", "check"]],
  ])("%s", (_n, events, status, effects) => {
    const r = run(events);
    expect(r.state.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });
});
