import { describe, expect, it } from "vitest";

import { SERVER_TOOLS, neuralgtrServer, type ServerDeps } from "./neuralgtr-server";

const deps = (over: Partial<ServerDeps> = {}): ServerDeps => ({
  version: "0.3.0",
  models: async () => [
    { id: "qwen3-8b", where: "this computer", context: 32768 },
    { id: "ext:abc:gpt-x", where: "OpenAI" },
  ],
  ask: async (o) => ({ model: o.model || "default-model", reply: `echo: ${o.prompt}` }),
  web: async (tool, args) => ({ output: `${tool} ${JSON.stringify(args)}`, ok: true }),
  ...over,
});

const req = (id: number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
const call = (name: string, args: unknown) => req(7, "tools/call", { name, arguments: args });

describe("NeuralGTR's MCP server", () => {
  it("initializes with the version the client asked for when it knows it, else its newest", async () => {
    const s = neuralgtrServer(deps());
    const known = await s.handle(req(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c", version: "1" } }));
    expect(known).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "neuralgtr", version: "0.3.0" } } });
    expect(await s.handle(req(2, "initialize", { protocolVersion: "1999-01-01" }))).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
  });

  it("lists read-only tools with object schemas", async () => {
    const r = (await neuralgtrServer(deps()).handle(req(1, "tools/list"))) as { result: { tools: typeof SERVER_TOOLS } };
    expect(r.result.tools.map((t) => t.name)).toEqual(["list_models", "ask_model", "web_search", "fetch_url"]);
    for (const t of r.result.tools) expect([t.inputSchema.type, t.annotations.readOnlyHint]).toEqual(["object", true]);
  });

  it("answers each tool through its dependency", async () => {
    const s = neuralgtrServer(deps());
    expect(await s.handle(call("list_models", {}))).toEqual({ jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: "qwen3-8b · this computer · 32K context\next:abc:gpt-x · OpenAI" }], isError: false } });
    expect(await s.handle(call("ask_model", { prompt: " hi ", model: "qwen3-8b" }))).toMatchObject({ result: { content: [{ text: "echo: hi\n\n(answered by qwen3-8b through NeuralGTR)" }], isError: false } });
    expect(await s.handle(call("web_search", { query: "node 24" }))).toMatchObject({ result: { content: [{ text: 'web_search {"query":"node 24"}' }] } });
    expect(await s.handle(call("fetch_url", { url: "https://example.com" }))).toMatchObject({ result: { content: [{ text: 'fetch_url {"url":"https://example.com"}' }] } });
  });

  it("passes the search setting through, off unless asked", async () => {
    const seen: string[] = [];
    const s = neuralgtrServer(deps({ ask: async (o) => (seen.push(o.search), { model: "m", reply: "r" }) }));
    await s.handle(call("ask_model", { prompt: "a" }));
    await s.handle(call("ask_model", { prompt: "a", web_search: "auto" }));
    await s.handle(call("ask_model", { prompt: "a", web_search: "yes please" }));
    expect(seen).toEqual(["off", "auto", "off"]);
  });

  it("turns bad arguments and failures into the tool's error text, not a protocol error", async () => {
    const s = neuralgtrServer(deps({ ask: async () => Promise.reject(new Error("the provider is down")), web: async () => ({ output: "Error: blocked address", ok: false }) }));
    expect(await s.handle(call("ask_model", { prompt: "" }))).toMatchObject({ result: { content: [{ text: "prompt is empty." }], isError: true } });
    expect(await s.handle(call("ask_model", { prompt: "x" }))).toMatchObject({ result: { content: [{ text: "Error: the provider is down" }], isError: true } });
    expect(await s.handle(call("fetch_url", { url: "http://10.0.0.1" }))).toMatchObject({ result: { content: [{ text: "Error: blocked address" }], isError: true } });
    expect(await neuralgtrServer(deps({ models: async () => [] })).handle(call("list_models", {}))).toMatchObject({ result: { isError: true } });
  });

  it("refuses unknown tools and methods and malformed messages", async () => {
    const s = neuralgtrServer(deps());
    expect(await s.handle(call("delete_everything", {}))).toMatchObject({ id: 7, error: { code: -32602 } });
    expect(await s.handle(req(3, "resources/list"))).toMatchObject({ id: 3, error: { code: -32601 } });
    expect(await s.handle([req(1, "ping")])).toMatchObject({ id: null, error: { code: -32600 } });
    expect(await s.handle({ id: 4, method: "ping" })).toMatchObject({ id: 4, error: { code: -32600 } });
    expect(await s.handle(req(5, "ping"))).toEqual({ jsonrpc: "2.0", id: 5, result: {} });
  });

  it("gives notifications no reply, and stops a running call when it is cancelled", async () => {
    const s = neuralgtrServer(
      deps({
        ask: (_o, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
      }),
    );
    expect(await s.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    const pending = s.handle(call("ask_model", { prompt: "long" }));
    expect(await s.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } })).toBeNull();
    expect(await pending).toMatchObject({ id: 7, result: { content: [{ text: "Stopped." }], isError: true } });
  });

  it("cuts a very long tool output with a note", async () => {
    const s = neuralgtrServer(deps({ web: async () => ({ output: "x".repeat(150_000), ok: true }) }));
    const r = (await s.handle(call("fetch_url", { url: "https://example.com" }))) as { result: { content: { text: string }[] } };
    expect(r.result.content[0].text).toHaveLength(100_000 + "\n\n[cut at 100000 characters]".length);
  });
});
