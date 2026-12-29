import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpTransport, McpClient, StdioTransport, changeOf, type FormAnswer, type McpChange } from "./mcp.js";
import { headerValue, modernHeaders, paramHeaders } from "./mcp-modern.js";

const signal = new AbortController().signal;
const V = "io.modelcontextprotocol/protocolVersion";

/** A server of the revision without a handshake: refuses `initialize`, asks a form before `book`, tells of changes. */
const MODERN = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const ok = (id, r) => send({ jsonrpc: "2.0", id, result: { resultType: "complete", ...r } });
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const start = () => {
    if (!m.params?._meta?.["${V}"]) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32022, message: "Unsupported protocol version", data: { supported: ["2026-07-28"] } } });
    if (m.method === "server/discover") return ok(m.id, { supportedVersions: ["2026-07-28"], capabilities: { tools: {}, resources: {}, extensions: { "x/y": { a: 1 } } }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "new" } } });
    if (m.method === "tools/list") return ok(m.id, { tools: [{ name: "book" }] });
    if (m.method === "tools/call") {
      if (process.env.GREEDY) return send({ jsonrpc: "2.0", id: m.id, result: { resultType: "input_required", inputRequests: { s: { method: "sampling/createMessage", params: {} } } } });
      const got = m.params.inputResponses;
      if (!got) return send({ jsonrpc: "2.0", id: m.id, result: { resultType: "input_required", requestState: "st", inputRequests: { room: { method: "elicitation/create", params: { mode: "form", message: "Which?", requestedSchema: { properties: { room: { type: "string" } } } } } } } });
      return ok(m.id, { content: [{ type: "text", text: got.room.content.room + " " + m.params.requestState }] });
    }
    if (m.method === "subscriptions/listen") {
      const sub = (n) => ({ "io.modelcontextprotocol/subscriptionId": n });
      send({ jsonrpc: "2.0", method: "notifications/subscriptions/acknowledged", params: { _meta: sub(m.id), notifications: { ...m.params.notifications, ...(process.env.NOLISTS ? { toolsListChanged: undefined } : {}) } } });
      const uri = m.params.notifications.resourceSubscriptions?.[0];
      send({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { _meta: sub(999), uri } });
      send({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { _meta: sub(m.id), uri: "file:///never-asked" } });
      send({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { _meta: sub(m.id), uri, title: "New" } });
      return;
    }
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
  };
  process.env.SLOW && m.method === "server/discover" ? setTimeout(start, 2400) : start();
});
`;
/** An older one whose program stops at a request before the handshake, unless it is told apart first. */
const LEGACY = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "server/discover") return process.env.SILENT ? undefined : send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Invalid params" } });
  if (m.id === undefined) return;
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { resources: { subscribe: true } }, serverInfo: { name: "old" } } });
  send({ jsonrpc: "2.0", id: m.id, result: {} });
  if (m.method === "resources/subscribe") { send({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri: m.params.uri } }); send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }); }
});
`;

const open: McpClient[] = [];
afterEach(() => open.splice(0).forEach((c) => c.close()));
const stdio = (source: string, env: Record<string, string> = {}, ask: ((f: unknown) => Promise<FormAnswer>) | null = null) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-"));
  writeFileSync(path.join(dir, "server.cjs"), source);
  const c = new McpClient(new StdioTransport(process.execPath, ["server.cjs"], { cwd: dir, env: { PATH: process.env.PATH ?? "", ...env } }), ask);
  open.push(c);
  return c;
};

describe("finding out which protocol a server speaks", () => {
  it.each([
    ["a modern one", MODERN, {}, "new"],
    ["a modern one that is slow to start", MODERN, { SLOW: "1" }, "new"],
    ["an older one that refuses the question", LEGACY, {}, "old"],
    ["an older one that says nothing to it", LEGACY, { SILENT: "1" }, "old"],
  ])("%s", async (_name, source, env, name) => {
    const c = stdio(source, env as Record<string, string>);
    await c.connect(signal);
    expect(c.serverName).toBe(name);
    expect(c.hasResources).toBe(true);
    if (name === "new") {
      expect(c.extensions).toEqual({ "x/y": { a: 1 } });
      expect((await c.listTools(signal)).map((t) => t.name)).toEqual(["book"]);
    }
  });

  it("says so when a modern server has no version in common, rather than trying the old handshake", async () => {
    const c = stdio(`require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => { const m = JSON.parse(l); console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32022, message: "Unsupported " + m.method, data: { supported: ["2030-01-01"] } } })); });`);
    await expect(c.connect(signal)).rejects.toThrow(/Unsupported server\/discover/);
  });
});

describe("a modern server that needs input", () => {
  it("gets the user's answer and its own state back with the same call", async () => {
    const c = stdio(MODERN, {}, async () => ({ action: "accept", content: { room: "double" } }));
    await c.connect(signal);
    expect(await c.callTool("book", {}, signal)).toEqual({ output: "double st" });
  });

  it("is refused what the app never offered", async () => {
    const c = stdio(MODERN, { GREEDY: "1" }, async () => ({ action: "accept", content: {} }));
    await c.connect(signal);
    await expect(c.callTool("book", {}, signal)).rejects.toThrow(/doesn't offer \(sampling/);
  });
});

describe("hearing what changes", () => {
  const hear = async (c: McpClient, want: Parameters<McpClient["watch"]>[0]) => {
    await c.connect(signal);
    const got: McpChange[] = [];
    const stop = new AbortController();
    const ended = c.watch(want, (x) => got.push(x), stop.signal);
    return { got, stop, ended };
  };

  it("passes on only its own subscription's changes to what was asked for", async () => {
    const h = await hear(stdio(MODERN), { uris: ["file:///a"], lists: [] });
    await vi.waitFor(() => expect(h.got).toEqual([{ kind: "resource", uri: "file:///a", params: { uri: "file:///a", title: "New" } }]));
    h.stop.abort();
    await h.ended;
  });

  it("refuses when the server can't tell about something asked for", async () => {
    const h = await hear(stdio(MODERN, { NOLISTS: "1" }), { uris: [], lists: ["tools"] });
    await expect(h.ended).rejects.toThrow(/doesn't tell when tools changes/);
  });

  it("subscribes the older way with an older server, and ends with an error when its program does", async () => {
    const c = stdio(LEGACY);
    const h = await hear(c, { uris: ["file:///a"], lists: ["tools"] });
    await vi.waitFor(() => expect(h.got.map((x) => x.kind)).toEqual(["resource", "tools"]));
    const failed = expect(h.ended).rejects.toThrow(/stopped/);
    c.close();
    await failed;
  });

  it.each([
    ["notifications/message", { data: "x" }],
    ["notifications/resources/updated", {}],
    ["notifications/resources/updated", { uri: "x".repeat(2001) }],
    ["toString", {}],
  ])("ignores %s %#", (method, params) => expect(changeOf(method, params)).toBeNull());
});

describe("a modern server over HTTP", () => {
  it("gets the version, method, name and marked arguments as headers, and no session", async () => {
    const seen: { headers: IncomingHttpHeaders; method: string }[] = [];
    const server = createServer((req, res) => {
      let b = "";
      req.on("data", (c: Buffer) => (b += c.toString()));
      req.on("end", () => {
        const m = JSON.parse(b) as { id: number; method: string };
        seen.push({ headers: req.headers, method: m.method });
        const reply = (status: number, o: unknown) => {
          res.writeHead(status, { "content-type": "application/json", "mcp-session-id": "nope" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(o as object) }));
        };
        if (m.method === "server/discover") return reply(200, { result: { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } } });
        if (m.method === "tools/list")
          return reply(200, { result: { tools: [{ name: "sql", inputSchema: { type: "object", properties: { region: { type: "string", "x-mcp-header": "Region" } } } }, { name: "bad", inputSchema: { properties: { n: { type: "number", "x-mcp-header": "N" } } } }] } });
        reply(400, { error: { code: -32020, message: "Header mismatch" } });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const c = new McpClient(new HttpTransport(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, {}));
    try {
      await c.connect(signal);
      expect((await c.listTools(signal)).map((t) => t.name)).toEqual(["sql"]);
      await expect(c.callTool("sql", { region: "Zürich" }, signal)).rejects.toThrow(/-32020: Header mismatch/);
      expect(seen.map((s) => s.method)).toEqual(["server/discover", "tools/list", "tools/call"]);
      expect(seen[2].headers).toMatchObject({ "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "sql", "mcp-param-region": "=?base64?WsO8cmljaA==?=" });
      expect(seen[2].headers["mcp-session-id"]).toBeUndefined();
    } finally {
      server.close();
    }
  });

  it.each([
    ["us-west1", "us-west1"],
    [" padded ", "=?base64?IHBhZGRlZCA=?="],
    ["line1\nline2", "=?base64?bGluZTEKbGluZTI=?="],
    ["=?base64?literal?=", "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?="],
  ])("encodes %j so it can't break out of its header", (v, want) => expect(headerValue(v)).toBe(want));

  it("repeats only marked arguments that are there, and refuses marks the protocol forbids", () => {
    const nested = { properties: { a: { type: "object", properties: { b: { type: "integer", "x-mcp-header": "B" } } } } };
    expect(modernHeaders("tools/call", { name: "t", arguments: { a: { b: 4 } } }, paramHeaders(nested)!)).toMatchObject({ "Mcp-Param-B": "4" });
    expect(modernHeaders("tools/call", { name: "t", arguments: { a: null } }, paramHeaders(nested)!)).not.toHaveProperty("Mcp-Param-B");
    for (const p of [{ a: { type: "string", "x-mcp-header": "A\r\nX: y" } }, { a: { type: "string", "x-mcp-header": "" } }, { a: { type: "string", "x-mcp-header": "Z" }, b: { type: "string", "x-mcp-header": "z" } }, { a: { type: "array", items: { type: "string", "x-mcp-header": "A" } } }])
      expect(paramHeaders({ properties: p }), JSON.stringify(p)).toBeNull();
  });
});
