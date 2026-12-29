import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { HttpTransport, McpClient, StdioTransport, callReconnecting, chatCallQuestion, mcpToolName, parseMcpConfig, parseServer, parseTools, projectMcpConfig, serverHash, sseMessages, toolResult } from "./mcp.js";
import { mcpPolicy, seatbeltProfile } from "./rules.js";

// A tiny stdio MCP server: initialize, one tool that echoes, one that fails.
const FAKE = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake" } } });
  else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "echo", description: "Echo text", inputSchema: { type: "object", properties: { text: { type: "string" } } }, annotations: { readOnlyHint: true } },
    { name: "fail", inputSchema: { type: "object" } } ] } });
  else if (m.method === "tools/call" && m.params.name === "whoami") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(m.params._meta ?? null) }] } });
  else if (m.method === "tools/call" && m.params.name === "echo") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "you said " + m.params.arguments.text }] } });
  else if (m.method === "tools/call" && m.params.name === "crash") { if (process.env.STAYS) send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "fine" }] } }); else process.exit(3); }
  else if (m.method === "tools/call") send({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: "it broke" }] } });
  else send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no such method" } });
});
`;

describe("mcp", () => {
  it("parses servers and refuses bad ones", () => {
    const servers = parseMcpConfig(
      JSON.stringify({
        mcpServers: {
          files: { command: "npx", args: ["-y", "some-server"], env: { TOKEN: "x", "bad key": "y" } },
          remote: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer t" } },
        },
      }),
    );
    expect(servers.files).toEqual({ type: "stdio", command: "npx", args: ["-y", "some-server"], env: { TOKEN: "x" } });
    expect(servers.remote).toEqual({ type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer t" } });
    expect(() => parseServer("x", { url: "https://user:pw@example.com/" })).toThrow(/user name or password/);
    expect(() => parseServer("x", { url: "file:///etc/passwd" })).toThrow(/http/);
    expect(() => parseServer("bad name", { command: "a" })).toThrow(/letters/);
    expect(() => parseServer("x", { command: "" })).toThrow(/command/);
    expect(() => parseMcpConfig("{}")).toThrow(/mcpServers/);
    expect(serverHash(servers.files)).not.toBe(serverHash(servers.remote));
  });

  it("merges a project's .neuralgtr/mcp.json and .mcp.json, the first winning on a name", () => {
    const cfg = (o: Record<string, unknown>) => JSON.stringify({ mcpServers: o });
    expect(projectMcpConfig([])).toBeNull();
    const root = cfg({ files: { command: "root-files" }, db: { command: "db" } });
    const only = projectMcpConfig([{ file: ".mcp.json", text: root }]);
    // One file alone hashes as its text, so approvals of an existing .mcp.json still hold.
    expect(only?.hash).toBe(createHash("sha256").update(root).digest("hex"));
    const both = projectMcpConfig([
      { file: ".neuralgtr/mcp.json", text: cfg({ files: { command: "ours" } }) },
      { file: ".mcp.json", text: root },
    ]);
    expect(both?.files).toEqual([".neuralgtr/mcp.json", ".mcp.json"]);
    expect(both?.servers.files).toMatchObject({ command: "ours" });
    expect(both?.servers.db).toMatchObject({ command: "db" });
    expect(both?.hash).not.toBe(only?.hash);
    const bad = projectMcpConfig([{ file: ".neuralgtr/mcp.json", text: "{" }, { file: ".mcp.json", text: root }]);
    expect(bad?.error).toMatch(/^\.neuralgtr\/mcp\.json is not valid JSON/);
    expect(bad?.servers).toEqual({});
  });

  it("names tools within 64 characters, keeping long names unique", () => {
    expect(mcpToolName("git hub", "create.issue")).toBe("mcp__git_hub__create_issue");
    const a = mcpToolName("server", "a".repeat(80));
    const b = mcpToolName("server", `${"a".repeat(79)}b`);
    expect(a.length).toBe(64);
    expect(a).not.toBe(b);
  });

  it("cleans tool lists and results", () => {
    expect(parseTools({ tools: [{ name: "t", annotations: { readOnlyHint: true } }, { nope: 1 }] })).toEqual([
      { name: "t", description: "", inputSchema: { type: "object", properties: {} }, readOnly: true, ui: { model: true, app: true } },
    ]);
    expect(toolResult({ content: [{ type: "text", text: "hi" }, { type: "image", data: "AAA", mimeType: "image/png" }] })).toEqual({ output: "hi\n\n[image]", image: "data:image/png;base64,AAA" });
    expect(toolResult({ structuredContent: { a: 1 } }).output).toContain('"a": 1');
    expect(() => toolResult({ isError: true, content: [{ type: "text", text: "bad" }] })).toThrow("bad");
  });

  it("reads JSON-RPC messages from an event stream", () => {
    expect(sseMessages('event: message\ndata: {"id":1}\n\n: comment\n\ndata: not json\n\ndata: {"id":2}\n\n')).toEqual([{ id: 1 }, { id: 2 }]);
  });

  describe("a server that is gone", () => {
    const signal = new AbortController().signal;
    /** Connections to the fake server as the app keeps them: one at a time, started again after a drop. */
    const fake = (env: (start: number) => Record<string, string> = () => ({})) => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-"));
      writeFileSync(path.join(dir, "server.cjs"), FAKE);
      let now: Promise<McpClient> | null = null;
      const state = { starts: 0 };
      const conn = {
        get: () =>
          (now ??= (async () => {
            const c = new McpClient(new StdioTransport(process.execPath, ["server.cjs"], { cwd: dir, env: { PATH: process.env.PATH ?? "", ...env(++state.starts) } }));
            await c.connect(signal);
            return c;
          })()),
        drop: (c: McpClient) => {
          now = null;
          c.close();
        },
      };
      onTestFinished(async () => void (await now)?.close());
      return { conn, state };
    };

    it("is started again for the next call", async () => {
      const { conn, state } = fake();
      const c = await conn.get();
      await expect(c.callTool("crash", {}, signal)).rejects.toThrow(/exit code 3/);
      expect(await callReconnecting(conn, false, (x) => x.callTool("echo", { text: "hi" }, signal))).toEqual({ output: "you said hi" });
      expect(state.starts).toBe(2);
    });
    it("never repeats a call that may have taken effect, and says so", async () => {
      const { conn, state } = fake((n) => (n > 1 ? { STAYS: "1" } : {}));
      await expect(callReconnecting(conn, false, (x) => x.callTool("crash", {}, signal))).rejects.toThrow(/may or may not have taken effect/);
      expect(state.starts).toBe(1);
      expect(await callReconnecting(conn, false, (x) => x.callTool("crash", {}, signal))).toEqual({ output: "fine" });
    });
    it("repeats one that only reads, once", async () => {
      const works = fake((n) => (n > 1 ? { STAYS: "1" } : {}));
      expect(await callReconnecting(works.conn, true, (x) => x.callTool("crash", {}, signal))).toEqual({ output: "fine" });
      const never = fake();
      await expect(callReconnecting(never.conn, true, (x) => x.callTool("crash", {}, signal))).rejects.toThrow(/exit code 3/);
      expect(never.state.starts).toBe(2);
    });
    it("gets a new session when a remote server has forgotten the old one, and passes other refusals on", async () => {
      let session = 0;
      const known = new Set<string>();
      let status = 0;
      const http = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const m = JSON.parse(Buffer.concat(chunks).toString() || "{}") as { id?: number; method?: string };
        const reply = (result: unknown, headers = {}) => res.writeHead(200, { "content-type": "application/json", ...headers }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
        if (m.method === "initialize") {
          known.add(`s${++session}`);
          return reply({ protocolVersion: "2025-06-18", capabilities: {} }, { "mcp-session-id": `s${session}` });
        }
        if (status) return res.writeHead(status).end();
        if (!known.has(String(req.headers["mcp-session-id"]))) return res.writeHead(404).end();
        if (m.id === undefined) return res.writeHead(202).end();
        reply({ content: [{ type: "text", text: "ok" }] });
      }).listen(0, "127.0.0.1");
      await new Promise((r) => http.once("listening", r));
      onTestFinished(() => void http.close());
      let now: Promise<McpClient> | null = null;
      const conn = {
        get: () =>
          (now ??= (async () => {
            const c = new McpClient(new HttpTransport(`http://127.0.0.1:${(http.address() as AddressInfo).port}/`, {}));
            await c.connect(signal);
            return c;
          })()),
        drop: () => void (now = null),
      };
      const call = () => callReconnecting(conn, false, (x) => x.callTool("t", {}, signal));
      expect(await call()).toEqual({ output: "ok" });
      known.clear();
      expect(await call()).toEqual({ output: "ok" });
      expect(session).toBe(2);
      status = 500;
      await expect(call()).rejects.toThrow(/answered 500/);
      expect(session).toBe(2);
    });
  });

  it("talks to a stdio server", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-"));
    writeFileSync(path.join(dir, "server.cjs"), FAKE);
    const client = new McpClient(new StdioTransport(process.execPath, ["server.cjs"], { cwd: dir, env: { PATH: process.env.PATH ?? "" } }));
    const signal = new AbortController().signal;
    try {
      await client.connect(signal);
      expect(client.serverName).toBe("fake");
      const tools = await client.listTools(signal);
      expect(tools.map((t) => [t.name, t.readOnly])).toEqual([
        ["echo", true],
        ["fail", false],
      ]);
      expect(await client.callTool("echo", { text: "hi" }, signal)).toEqual({ output: "you said hi" });
      await expect(client.callTool("fail", {}, signal)).rejects.toThrow("it broke");
      // The Code session's id rides in _meta for the server's logs, and nothing is sent without one.
      expect(await client.callTool("whoami", {}, signal, "s-123")).toEqual({ output: '{"neuralgtr/sessionId":"s-123"}' });
      expect(await client.callTool("whoami", {}, signal)).toEqual({ output: "null" });
    } finally {
      client.close();
    }
  });

  it("sandboxes local servers: writes only in the project, temp and caches; private folders unreadable", () => {
    const profile = seatbeltProfile(mcpPolicy({ root: "/Users/me/proj", home: "/Users/me", tmp: ["/private/tmp"] }));
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(subpath "/Users/me/proj")');
    expect(profile).toContain('(subpath "/Users/me/.npm")');
    expect(profile).toContain('(subpath "/Users/me/.ssh")');
    expect(profile).not.toContain("deny network");
  });

  it("asks about a chat's call with the server, the tool and what the model will send, cut when long", () => {
    const q = chatCallQuestion("mcp__github__create_issue", { title: "Bug", body: "x".repeat(3000) });
    expect(q.message).toBe("Let the model use create_issue on your MCP server github?");
    expect(q.detail).toContain('"title": "Bug"');
    expect(q.detail).toContain("…");
    expect(q.detail.length).toBeLessThan(1800);
  });
});
