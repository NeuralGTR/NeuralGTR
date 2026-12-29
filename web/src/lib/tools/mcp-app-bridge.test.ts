import { beforeEach, describe, expect, it } from "vitest";

import { FIRST, createBridge, transition, type AppState, type Host } from "./mcp-app-bridge";

type Msg = Record<string, unknown> & { result?: Record<string, unknown>; error?: { code: number; message: string } };
let out: Msg[];
let did: string[];
let yes: boolean;
let clock: number;
let bridge: ReturnType<typeof createBridge>;

const settle = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => {
  out = [];
  did = [];
  yes = true;
  clock = 0;
  const host: Host = {
    post: (m) => void out.push(m),
    callTool: async (name, args) => (did.push(`call ${name} ${JSON.stringify(args)}`), { content: [] }),
    readResource: async (uri) => (did.push(`read ${uri}`), { contents: [] }),
    openLink: async (url) => (did.push(`open ${url}`), yes),
    sendMessage: async (text) => (did.push(`say ${text}`), yes),
    resize: (h) => void did.push(`size ${h}`),
    initialized: () => void did.push("ready"),
    stop: () => void did.push("stop"),
  };
  bridge = createBridge({ tool: { name: "show", inputSchema: {} }, args: { q: 1 }, ref: { server: "shop", result: { content: [] } }, hostContext: { theme: "dark" } }, host, () => clock);
});
const ask = async (method: string, params?: unknown, id: unknown = 1) => {
  out = [];
  bridge.receive({ jsonrpc: "2.0", id, method, params });
  await settle();
  return out[0];
};
const start = async () => {
  const r = await ask("ui/initialize", { protocolVersion: "2026-01-26" });
  bridge.receive({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
  return r;
};

describe("an app's messages", () => {
  it("greets it, then gives it the call and its result, in that order and once", async () => {
    const r = await start();
    expect(r.result).toMatchObject({ protocolVersion: "2026-01-26", hostContext: { theme: "dark", displayMode: "inline", toolInfo: { tool: { name: "show" } } } });
    bridge.receive({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    expect(out.slice(1).map((m) => m.method)).toEqual(["ui/notifications/tool-input", "ui/notifications/tool-result"]);
    expect(out[1].params).toEqual({ arguments: { q: 1 } });
    expect(did).toEqual(["ready"]);
  });

  it.each([["tools/call", { name: "buy" }], ["ui/open-link", { url: "https://a.com" }], ["ui/message", { role: "user", content: { type: "text", text: "x" } }], ["resources/read", { uri: "ui://a" }]])("does nothing before it said it is ready: %s", async (method, params) => {
    expect((await ask(method, params)).error).toBeTruthy();
    bridge.receive({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    expect((await ask(method, params)).error).toBeTruthy();
    expect(did).toEqual([]);
  });

  it("passes on what it may ask for", async () => {
    await start();
    expect((await ask("tools/call", { name: "buy", arguments: { n: 2 } })).result).toEqual({ content: [] });
    await ask("resources/read", { uri: "ui://a/x" });
    await ask("ui/open-link", { url: "https://a.com/x" });
    await ask("ui/message", { role: "user", content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] });
    bridge.receive({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 90 } });
    expect(did).toEqual(["ready", 'call buy {"n":2}', "read ui://a/x", "open https://a.com/x", "say one\n\ntwo", "size 90"]);
  });

  it("tells it when the user said no", async () => {
    await start();
    yes = false;
    expect((await ask("ui/open-link", { url: "https://a.com" })).error).toBeTruthy();
    expect((await ask("ui/message", { role: "user", content: { type: "text", text: "x" } })).error).toBeTruthy();
  });

  it.each([
    ["tools/call", { name: 7 }],
    ["tools/call", { name: "x", arguments: [1] }],
    ["tools/call", undefined],
    ["resources/read", { uri: "" }],
    ["ui/open-link", { url: "javascript:alert(1)" }],
    ["ui/open-link", { url: "file:///etc/passwd" }],
    ["ui/open-link", { url: "https://bank.com@evil.com" }],
    ["ui/open-link", { url: "neuralgtr://x" }],
    ["ui/message", { role: "assistant", content: { type: "text", text: "x" } }],
    ["ui/message", { role: "user", content: { type: "image", data: "x" } }],
    ["ui/message", { role: "user", content: { type: "text", text: "x".repeat(4001) } }],
    ["ui/update-model-context", { content: [] }],
    ["sampling/createMessage", {}],
    ["code:tool", { name: "run_command" }],
  ])("refuses %s %j", async (method, params) => {
    await start();
    expect((await ask(method, params)).error).toBeTruthy();
    expect(did).toEqual(["ready"]);
  });

  it("never lets it cover the window by itself", async () => {
    await start();
    expect((await ask("ui/request-display-mode", { mode: "fullscreen" })).result).toEqual({ mode: "inline" });
  });

  it.each([null, "text", [], { method: "ping", id: 1 }, { jsonrpc: "1.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" }, { jsonrpc: "2.0", id: 1, result: {} }])("ignores what isn't a request: %j", async (m) => {
    await start();
    out = [];
    bridge.receive(m);
    await settle();
    expect(out).toEqual([]);
  });

  it("is stopped when it floods or sends something huge", async () => {
    await start();
    for (let i = 0; i < 310; i++) bridge.receive({ jsonrpc: "2.0", method: "notifications/message" });
    expect(did).toContain("stop");
    did = [];
    clock = 60_000;
    bridge.receive({ jsonrpc: "2.0", method: "notifications/message", params: "x".repeat(1_000_001) });
    expect(did).toEqual(["stop"]);
  });

  it("gets nothing and does nothing once closed, an answer on its way included", async () => {
    await start();
    out = [];
    bridge.receive({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "slow" } });
    bridge.close();
    await settle();
    bridge.receive({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "late" } });
    expect(out.map((m) => m.method)).toEqual(["ui/resource-teardown"]);
    expect(did).not.toContain("call late {}");
  });
});

describe("an app's lifecycle", () => {
  const run = (events: Parameters<typeof transition>[1][], from: AppState = FIRST) => events.reduce(transition, from);
  it("loads, starts and is ready", () => {
    expect(run([{ type: "loaded", attempt: 1 }, { type: "initialized", attempt: 1 }, { type: "problem", attempt: 1, problem: "silent" }])).toEqual({ status: "ready", attempt: 1 });
  });
  it("ends when it is silent, breaks a rule or can't be read, and starts again only when asked", () => {
    expect(run([{ type: "loaded", attempt: 1 }, { type: "problem", attempt: 1, problem: "silent" }])).toMatchObject({ status: "ended", problem: "silent" });
    const ended = run([{ type: "problem", attempt: 1, problem: "failed", error: "x" }, { type: "initialized", attempt: 1 }]);
    expect(ended).toMatchObject({ status: "ended", error: "x" });
    // The first try's late answers don't count for the second.
    expect(run([{ type: "retry" }, { type: "loaded", attempt: 1 }, { type: "problem", attempt: 1, problem: "stopped" }], ended)).toEqual({ status: "loading", attempt: 2 });
    expect(run([{ type: "retry" }])).toBe(FIRST);
  });
});
