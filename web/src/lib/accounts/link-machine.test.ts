import { describe, expect, it } from "vitest";

import { startLink, transition, type LinkEvent, type LinkState } from "./link-machine";

const info = { code: "BCDF-GHJK", name: "NeuralGTR Desktop on macOS", createdAt: 1 };
const run = (events: LinkEvent[], from: LinkState = startLink()) => events.reduce(transition, from);

describe("desktop sign-in approval page", () => {
  it.each<[string, LinkEvent[], LinkState["status"]]>([
    ["approve", [{ type: "loaded", attempt: 1, info }, { type: "decide", approve: true }, { type: "decided" }], "done"],
    ["not signed in", [{ type: "load-failed", attempt: 1, error: "Sign in first.", signIn: true }], "sign-in"],
    ["code gone", [{ type: "load-failed", attempt: 1, error: "gone", signIn: false }], "failed"],
    ["stale load ignored", [{ type: "loaded", attempt: 2, info }], "loading"],
    ["failed decision can be retried", [{ type: "loaded", attempt: 1, info }, { type: "decide", approve: true }, { type: "decide-failed", error: "net", gone: false }], "ask"],
    ["code ended while deciding", [{ type: "loaded", attempt: 1, info }, { type: "decide", approve: true }, { type: "decide-failed", error: "gone", gone: true }], "failed"],
  ])("%s", (_name, events, status) => {
    expect(run(events).status).toBe(status);
  });

  it("a second click while deciding changes nothing", () => {
    const deciding = run([{ type: "loaded", attempt: 1, info }, { type: "decide", approve: false }]);
    expect(transition(deciding, { type: "decide", approve: true })).toBe(deciding);
    expect(run([{ type: "decided" }], deciding)).toEqual({ status: "done", approved: false, name: info.name });
  });
});
