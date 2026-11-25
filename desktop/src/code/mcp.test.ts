import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { McpClient, StdioTransport, mcpToolName, parseMcpConfig, parseServer, parseTools, serverHash, sseMessages, toolResult } from "./mcp.js";
import { mcpProfile } from "./rules.js";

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
    } finally {
      client.close();
    }
  });

  it("sandboxes local servers: writes only in the project, temp and caches; private folders unreadable", () => {
    const profile = mcpProfile({ root: "/Users/me/proj", home: "/Users/me", tmp: ["/private/tmp"] });
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(subpath "/Users/me/proj")');
    expect(profile).toContain('(subpath "/Users/me/.npm")');
    expect(profile).toContain('(subpath "/Users/me/.ssh")');
    expect(profile).not.toContain("deny network");
  });
});
