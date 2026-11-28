import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { McpClient, StdioTransport, chatCallQuestion, mcpToolName, parseMcpConfig, parseServer, parseTools, projectMcpConfig, serverHash, sseMessages, toolResult } from "./mcp.js";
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
      { name: "t", description: "", inputSchema: { type: "object", properties: {} }, readOnly: true },
    ]);
    expect(toolResult({ content: [{ type: "text", text: "hi" }, { type: "image", data: "AAA", mimeType: "image/png" }] })).toEqual({ output: "hi\n\n[image]", image: "data:image/png;base64,AAA" });
    expect(toolResult({ structuredContent: { a: 1 } }).output).toContain('"a": 1');
    expect(() => toolResult({ isError: true, content: [{ type: "text", text: "bad" }] })).toThrow("bad");
  });

  it("reads JSON-RPC messages from an event stream", () => {
    expect(sseMessages('event: message\ndata: {"id":1}\n\n: comment\n\ndata: not json\n\ndata: {"id":2}\n\n')).toEqual([{ id: 1 }, { id: 2 }]);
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
