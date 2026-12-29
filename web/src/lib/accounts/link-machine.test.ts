import { describe, expect, it } from "vitest";

import { linkParams, startLink, transition, type LinkEvent, type LinkState } from "./link-machine";

const loaded = (email: string | null, attempt = 1): LinkEvent => ({ type: "loaded", attempt, email, name: "Cemal's MacBook" });
const back = "http://127.0.0.1:51234/callback?code=x&state=y";
const run = (events: LinkEvent[], from: LinkState = startLink()) => events.reduce(transition, from);

describe("desktop sign-in approval page", () => {
  it.each<[string, LinkEvent[], LinkState["status"]]>([
    ["approve", [loaded("a@example.com"), { type: "decide", approve: true }, { type: "decided", redirect: back }], "done"],
    ["not signed in", [loaded(null)], "sign-in"],
    ["session check failed", [{ type: "load-failed", attempt: 1, error: "offline" }], "failed"],
    ["stale load ignored", [loaded("a@example.com", 2)], "loading"],
    ["failed decision can be retried", [loaded("a@example.com"), { type: "decide", approve: true }, { type: "decide-failed", error: "net", gone: false }], "ask"],
    ["a bad link ends it", [loaded("a@example.com"), { type: "decide", approve: true }, { type: "decide-failed", error: "bad", gone: true }], "failed"],
  ])("%s", (_name, events, status) => {
    expect(run(events).status).toBe(status);
  });

  it("a second click while deciding changes nothing, and turning it down still goes back to the app", () => {
    const deciding = run([loaded("a@example.com"), { type: "decide", approve: false }]);
    expect(transition(deciding, { type: "decide", approve: true })).toBe(deciding);
    expect(run([{ type: "decided", redirect: back }], deciding)).toEqual({ status: "done", approved: false, name: "Cemal's MacBook", redirect: back });
  });

  it.each<[string, string, boolean]>([
    ["what the app opens", "port=51234&state=abc&challenge=def&name=Mac", true],
    ["no port", "state=abc&challenge=def", false],
    ["a host instead of a port", "port=evil.example&state=abc&challenge=def", false],
    ["no challenge", "port=51234&state=abc", false],
    ["what the extension opens", "extension=abcdefghijklmnopabcdefghijklmnop&state=abc&challenge=def", true],
    ["an extension id that isn't Chrome's", "extension=evil.example&state=abc&challenge=def", false],
    ["what ngtr opens", "port=51234&client=cli&state=abc&challenge=def", true],
    ["a client this page doesn't know", "port=51234&client=other&state=abc&challenge=def", false],
    ["both a port and an extension", "port=51234&extension=abcdefghijklmnopabcdefghijklmnop&state=abc&challenge=def", false],
  ])("reads the query: %s", (_n, q, ok) => {
    expect(linkParams(new URLSearchParams(q)) !== null).toBe(ok);
  });
});
