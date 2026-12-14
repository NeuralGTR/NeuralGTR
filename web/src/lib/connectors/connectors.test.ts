import { describe, expect, it } from "vitest";

import type { McpServerView } from "@/lib/agent/sessions";

import { IDLE, transition, withTarget, type ConnectEvent, type ConnectState } from "./connect-machine";
import { CONNECTORS, connectorById, connectorFor, findConnectors, tokenHeader } from "./directory";

const view = (v: Partial<McpServerView> & { name: string }): McpServerView => ({ type: "http", envKeys: [], headerKeys: [], ...v });

describe("the connector directory", () => {
  it("has ids that are valid, unique MCP server names and https addresses without credentials", () => {
    const ids = CONNECTORS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CONNECTORS) {
      // desktop/src/code/mcp.ts parseServer's name rule; the tool names are mcp__<id>__<tool> within 64 characters.
      expect(c.id).toMatch(/^[a-z0-9-]{1,20}$/);
      const u = new URL(c.url);
      expect([u.protocol, u.username, u.password, u.search]).toEqual(["https:", "", "", ""]);
      expect(c.auth === "token").toBe(!!c.token);
    }
  });

  it("finds a saved server's connector by address, a trailing slash aside", () => {
    expect(connectorFor("https://mcp.stripe.com/")?.id).toBe("stripe");
    expect(connectorFor("https://api.githubcopilot.com/mcp")?.id).toBe("github");
    expect(connectorFor("https://mcp.stripe.com/other")).toBeUndefined();
    expect(connectorFor("not a url")).toBeUndefined();
  });

  it("searches names and ids within a category", () => {
    expect(findConnectors("jira").map((c) => c.id)).toEqual(["atlassian"]);
    expect(findConnectors("nothing like this")).toEqual([]);
    expect(findConnectors("atlassian").map((c) => c.id)).toEqual(["atlassian"]);
    expect(findConnectors("", "docs").every((c) => c.category === "docs")).toBe(true);
    expect(findConnectors("git", "code").map((c) => c.id)).toEqual(["github", "gitlab"]);
  });

  it("writes a token connector's header from the pasted token", () => {
    const github = connectorById("github")!;
    expect(tokenHeader(github, "  ghp_x ")).toEqual({ Authorization: "Bearer ghp_x" });
    expect(tokenHeader(github, " ")).toEqual({});
    expect(tokenHeader(connectorById("notion")!, "x")).toEqual({});
  });
});

describe("connecting", () => {
  const notion = connectorById("notion")!;
  const github = connectorById("github")!;

  it("adds the connector to the saved list, keeping the others' stored values", () => {
    const saved = [view({ name: "fs", type: "stdio", command: "npx", args: ["-y", "x"], envKeys: ["KEY"] }), view({ name: "docs", url: "https://example.com/mcp", headerKeys: ["Authorization"] })];
    const r = withTarget(saved, { kind: "connector", connector: notion, token: "" });
    expect(r).toEqual({
      name: "notion",
      signIn: true,
      servers: [
        { name: "fs", type: "stdio", command: "npx", args: ["-y", "x"], env: { KEY: null } },
        { name: "docs", type: "http", url: "https://example.com/mcp", headers: { Authorization: null } },
        { name: "notion", type: "http", url: notion.url, headers: {} },
      ],
    });
  });

  it("picks a free name when another server already uses the id", () => {
    const r = withTarget([view({ name: "github", url: "https://example.com/mcp" })], { kind: "connector", connector: github, token: "t" });
    expect(r.name).toBe("github-2");
    expect(r.signIn).toBe(false);
    expect(r.servers[1]).toEqual({ name: "github-2", type: "http", url: github.url, headers: { Authorization: "Bearer t" } });
  });

  it("updates the same connector in place, keeping its token unless a new one is pasted", () => {
    const saved = [view({ name: "gh", url: "https://api.githubcopilot.com/mcp/", headerKeys: ["Authorization"] })];
    expect(withTarget(saved, { kind: "connector", connector: github, token: "" }).servers).toEqual([{ name: "gh", type: "http", url: github.url, headers: { Authorization: null } }]);
    expect(withTarget(saved, { kind: "connector", connector: github, token: "new" }).servers).toEqual([{ name: "gh", type: "http", url: github.url, headers: { Authorization: "Bearer new" } }]);
  });

  it("adds a custom address under its own name, without a sign-in step", () => {
    const r = withTarget([], { kind: "custom", name: "mine", url: "https://mcp.example.org/mcp", headers: { "X-Key": "k" } });
    expect(r).toEqual({ name: "mine", signIn: false, servers: [{ name: "mine", type: "http", url: "https://mcp.example.org/mcp", headers: { "X-Key": "k" } }] });
  });
});

describe("the connect lifecycle", () => {
  const run = (events: ConnectEvent[], from: ConnectState = IDLE) => events.reduce<{ state: ConnectState; effects: unknown[] }>((acc, e) => transition(acc.state, e), { state: from, effects: [] });

  it("saves, then signs in, then ends idle", () => {
    const a = transition(IDLE, { type: "connect", name: "notion" });
    expect(a.effects).toEqual([{ type: "save" }]);
    const b = transition(a.state, { type: "saved", attempt: 1, signIn: true });
    expect(b.effects).toEqual([{ type: "signIn", name: "notion" }]);
    expect(transition(b.state, { type: "done", attempt: 1 }).state).toEqual({ status: "idle", attempt: 1 });
  });

  it("ends after saving when there is no sign-in", () => {
    expect(run([{ type: "connect", name: "exa" }, { type: "saved", attempt: 1, signIn: false }]).state).toEqual({ status: "idle", attempt: 1 });
  });

  it("refuses a second change while one runs (the list is saved whole)", () => {
    const working = transition(IDLE, { type: "connect", name: "a" }).state;
    expect(transition(working, { type: "remove", name: "b" })).toEqual({ state: working, effects: [] });
  });

  it("ignores a stale result and keeps a failure until dismissed", () => {
    const first = run([{ type: "connect", name: "a" }, { type: "failed", attempt: 1, error: "no" }]).state;
    expect(first).toEqual({ status: "failed", attempt: 1, name: "a", error: "no" });
    const second = transition(first, { type: "connect", name: "b" }).state;
    expect(transition(second, { type: "done", attempt: 1 }).state).toBe(second);
    expect(transition(first, { type: "dismiss" }).state).toEqual({ status: "idle", attempt: 1 });
  });

  it("removes in one step", () => {
    const r = run([{ type: "remove", name: "a" }]);
    expect(r.effects).toEqual([{ type: "remove", name: "a" }]);
    expect(transition(r.state, { type: "done", attempt: 1 }).state.status).toBe("idle");
  });
});
