import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { HttpTransport, McpAuthRequired, McpClient, StdioTransport, checkFormAnswer, parseElicitation, type FormAnswer, type FormRequest } from "./mcp.js";

// A stdio server with resources whose `book` tool asks for a form before it answers.
const SERVER = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let caps = {};
const waiting = new Map();
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method && waiting.has(m.id)) {
    const call = waiting.get(m.id); waiting.delete(m.id);
    const r = m.result ?? {};
    return send({ jsonrpc: "2.0", id: call, result: { content: [{ type: "text", text: r.action === "accept" ? "booked " + r.content.room + " x" + r.content.nights : r.action ?? "error" }] } });
  }
  if (m.id === undefined) return;
  if (m.method === "initialize") { caps = m.params.capabilities; send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: "hotel" } } }); }
  else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "book", inputSchema: { type: "object" } }] } });
  else if (m.method === "tools/call") {
    if (!caps.elicitation) return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "no forms" }] } });
    waiting.set("e" + m.id, m.id);
    send({ jsonrpc: "2.0", id: "e" + m.id, method: "elicitation/create", params: { message: "Which room?", requestedSchema: { type: "object", properties: { room: { type: "string", enum: ["single", "double"] }, nights: { type: "integer", minimum: 1 } }, required: ["room"] } } });
  }
  else if (m.method === "resources/list") send({ jsonrpc: "2.0", id: m.id, result: { resources: [{ uri: "file:///rooms.md", name: "Rooms", mimeType: "text/markdown" }] } });
  else if (m.method === "resources/read") send({ jsonrpc: "2.0", id: m.id, result: { contents: [{ uri: m.params.uri, text: "# Rooms" }] } });
  else send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no" } });
});
`;

const stdio = (ask: ((f: FormRequest) => Promise<FormAnswer>) | null) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-"));
  writeFileSync(path.join(dir, "server.cjs"), SERVER);
  return new McpClient(new StdioTransport(process.execPath, ["server.cjs"], { cwd: dir, env: { PATH: process.env.PATH ?? "" } }), ask);
};

const signal = new AbortController().signal;

describe("MCP forms and resources", () => {
  it("shows a server's form during a call and sends the answer back; without a way to ask, offers no forms", async () => {
    const seen: FormRequest[] = [];
    const client = stdio(async (f) => (seen.push(f), { action: "accept", content: checkFormAnswer(f, { room: "double", nights: 2 }) }));
    const plain = stdio(null);
    try {
      await client.connect(signal);
      expect(client.hasResources).toBe(true);
      expect(await client.callTool("book", {}, signal)).toEqual({ output: "booked double x2" });
      expect(seen[0]).toMatchObject({ message: "Which room?", fields: [{ name: "room", required: true, options: ["single", "double"] }, { name: "nights", type: "integer", min: 1 }] });
      await plain.connect(signal);
      expect(await plain.callTool("book", {}, signal)).toEqual({ output: "no forms" });
    } finally {
      client.close();
      plain.close();
    }
  });

  it("lists and reads resources", async () => {
    const client = stdio(null);
    try {
      await client.connect(signal);
      expect(await client.listResources(signal)).toEqual([{ uri: "file:///rooms.md", name: "Rooms", description: "", mimeType: "text/markdown" }]);
      expect(await client.readResource("file:///rooms.md", signal)).toEqual({ output: "# Rooms" });
    } finally {
      client.close();
    }
  });

  it.each<[string, unknown, RegExp | null]>([
    ["a flat form", { message: "Hi", requestedSchema: { properties: { a: { type: "string", format: "email" }, b: { type: "boolean" } } } }, null],
    ["no message", { requestedSchema: { properties: {} } }, /no message/],
    ["a nested object", { message: "Hi", requestedSchema: { properties: { a: { type: "object" } } } }, /text, number or yes\/no/],
    ["a bad field name", { message: "Hi", requestedSchema: { properties: { "a b": { type: "string" } } } }, /bad name/],
  ])("checks the form a server sends: %s", (_name, params, error) => {
    if (error) expect(() => parseElicitation(params)).toThrow(error);
    else expect(parseElicitation(params).fields.map((f) => f.name)).toEqual(["a", "b"]);
  });

  it.each<[string, Record<string, unknown>, RegExp | Record<string, unknown>]>([
    ["a full answer", { room: "single", nights: "3", mail: "a@b.co", ok: true }, { room: "single", nights: 3, mail: "a@b.co", ok: true }],
    ["optional fields left out", { room: "single" }, { room: "single" }],
    ["a missing required field", { nights: 2 }, /Room is required/],
    ["a choice not offered", { room: "suite" }, /Pick one/],
    ["a fraction for a whole number", { room: "single", nights: 1.5 }, /whole number/],
    ["below the minimum", { room: "single", nights: 0 }, /at least 1/],
    ["a bad email", { room: "single", mail: "nope" }, /email/],
    ["text for yes/no", { room: "single", ok: "yes" }, /yes or no/],
  ])("checks the user's answer against the form: %s", (_name, content, want) => {
    const form = parseElicitation({
      message: "m",
      requestedSchema: {
        properties: { room: { type: "string", title: "Room", enum: ["single", "double"] }, nights: { type: "integer", minimum: 1 }, mail: { type: "string", format: "email" }, ok: { type: "boolean" } },
        required: ["room"],
      },
    });
    if (want instanceof RegExp) expect(() => checkFormAnswer(form, content)).toThrow(want);
    else expect(checkFormAnswer(form, content)).toEqual(want);
  });
});

/** A Streamable HTTP server: replies as an event stream, asks a form mid-stream, and wants a bearer token. */
async function httpServer(token: string) {
  const body = (req: IncomingMessage) => new Promise<string>((r) => {
    let b = "";
    req.on("data", (c: Buffer) => (b += c.toString()));
    req.on("end", () => r(b));
  });
  const answers = new Map<string, (v: unknown) => void>();
  const server = createServer((req, res) => {
    void body(req).then((raw) => {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401, { "www-authenticate": 'Bearer resource_metadata="https://auth.example/.well-known/oauth-protected-resource"' });
        return res.end();
      }
      const m = JSON.parse(raw) as { id?: number | string; method?: string; params?: { protocolVersion?: string }; result?: unknown };
      if (m.id !== undefined && !m.method) {
        answers.get(String(m.id))?.(m.result);
        res.writeHead(202);
        return res.end();
      }
      if (m.id === undefined) {
        res.writeHead(202);
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (o: unknown) => res.write(`event: message\ndata: ${JSON.stringify(o)}\n\n`);
      if (m.method === "initialize") return res.end(`data: ${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion, capabilities: {}, serverInfo: { name: "remote" } } })}`);
      // tools/call: a form first, then the result once it is answered.
      answers.set("f1", (r) => {
        event({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `got ${JSON.stringify(r)}` }] } });
        res.end();
      });
      event({ jsonrpc: "2.0", id: "f1", method: "elicitation/create", params: { message: "Confirm?", requestedSchema: { properties: { yes: { type: "boolean" } } } } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, close: () => server.close() };
}

describe("MCP over HTTP", () => {
  it("answers a form sent in the middle of a streamed reply, with a token from the sign-in", async () => {
    const s = await httpServer("t1");
    let refreshed = 0;
    let token = "old";
    const client = new McpClient(
      new HttpTransport(s.url, {}, { token: async () => token, refresh: async () => ((token = "t1"), ++refreshed > 0) }),
      async () => ({ action: "accept", content: { yes: true } }),
    );
    try {
      await client.connect(signal);
      expect(refreshed).toBe(1);
      expect(await client.callTool("x", {}, signal)).toEqual({ output: 'got {"action":"accept","content":{"yes":true}}' });
    } finally {
      s.close();
    }
  });

  it("asks for a sign-in when the server refuses and no refresh helps, keeping the server's challenge", async () => {
    const s = await httpServer("t1");
    const client = new McpClient(new HttpTransport(s.url, {}, { token: async () => null, refresh: async () => false }));
    try {
      const e = await client.connect(signal).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(McpAuthRequired);
      expect((e as McpAuthRequired).challenge).toContain("resource_metadata");
    } finally {
      s.close();
    }
  });
});
