import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decodeDeviceConnections, PROVIDERS_HEADER } from "@/lib/models/providers";
import { decodeSearchBackend, SEARCH_HEADER } from "@/lib/search/backends";

import { envConnections, envHeaders, envKeyNames, envSearchBackend } from "./env-keys";

// A stand-in for an OpenAI-compatible provider on loopback: its model list and a streamed reply, and what it was sent.
let server: Server;
let base = "";
const seen: { path: string; auth?: string; body?: Record<string, unknown> }[] = [];

const read = (req: IncomingMessage) => new Promise<string>((r) => {
  let s = "";
  req.on("data", (d) => (s += d));
  req.on("end", () => r(s));
});

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const text = await read(req);
    seen.push({ path: req.url ?? "", auth: req.headers.authorization, body: text ? JSON.parse(text) : undefined });
    if (req.url === "/v1/models") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "coder-7b", context_length: 32768 }] }));
    if (req.url === "/v1/chat/completions") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hel" } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "lo" } }] })}\n\n`);
      return res.end("data: [DONE]\n\n");
    }
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The catalog is fetched from models.dev on first use; here it gets the stand-in's 404 (no catalog).
  process.env.NEURALGTR_MODEL_CATALOG_URL = `${base}/catalog.json`;
});
afterAll(() => server.close());

describe("keys from the environment", () => {
  it("reads providers, a custom server and a search key; names never carry the key", () => {
    const env = { ANTHROPIC_API_KEY: "sk-ant-12345678", OPENAI_API_KEY: "short", NGTR_BASE_URL: "http://127.0.0.1:11434/v1/", EXA_API_KEY: "exa-12345678" };
    const conns = envConnections(env);
    expect(conns.map((c) => [c.id, c.kind, c.baseUrl])).toEqual([
      ["envanthropic", "anthropic", "https://api.anthropic.com"],
      ["envcustom", "custom", "http://127.0.0.1:11434/v1"],
    ]);
    expect(envSearchBackend(env)).toEqual({ kind: "exa", key: "exa-12345678" });
    expect(envKeyNames(env)).toEqual(["ANTHROPIC_API_KEY", "NGTR_BASE_URL", "EXA_API_KEY"]);
    expect(envKeyNames(env).join(" ")).not.toContain("12345678");
  });

  it("NGTR_PROVIDER keeps one; NGTR_SEARCH wins and must name a backend", () => {
    expect(envConnections({ ANTHROPIC_API_KEY: "sk-ant-12345678", GROQ_API_KEY: "gsk-12345678", NGTR_PROVIDER: "groq" }).map((c) => c.kind)).toEqual(["groq"]);
    expect(envSearchBackend({ NGTR_SEARCH: "tavily:tvly-123456", EXA_API_KEY: "exa-12345678" })).toEqual({ kind: "tavily", key: "tvly-123456" });
    expect(envSearchBackend({ NGTR_SEARCH: "bing:abc12345" })).toBeNull();
    expect(envSearchBackend({ NGTR_SEARCH: "searxng:http://127.0.0.1:8888/" })).toEqual({ kind: "searxng", url: "http://127.0.0.1:8888" });
  });

  it("goes to a server in the same headers the web app sends a browser's keys in", () => {
    const h = envHeaders(envConnections({ DEEPSEEK_API_KEY: "sk-ds-12345678" }), { kind: "exa", key: "exa-12345678" });
    expect(decodeDeviceConnections(h[PROVIDERS_HEADER]).map((c) => [c.kind, c.key])).toEqual([["deepseek", "sk-ds-12345678"]]);
    expect(decodeSearchBackend(h[SEARCH_HEADER])).toEqual({ kind: "exa", key: "exa-12345678" });
    expect(envHeaders([], null)).toEqual({});
  });
});

describe("--standalone", () => {
  it("lists the provider's models and streams a reply from it, with the key and without the app's own fields", async () => {
    const { standalone } = await import("./standalone");
    const s = standalone(envConnections({ NGTR_BASE_URL: `${base}/v1`, NGTR_API_KEY: "local-key-1" }), null);
    const models = (await (await s.fetch("/api/models")).json()) as { data: { id: string; context_length?: number; provider?: { label: string } }[] };
    expect(models.data.map((m) => [m.id, m.context_length, m.provider?.label])).toEqual([["ext:envcustom:coder-7b", 32768, "NGTR_BASE_URL"]]);

    const res = await s.fetch("/api/chat", { method: "POST", body: JSON.stringify({ model: "ext:envcustom:coder-7b", messages: [{ role: "user", content: "hi" }], stream: true, web_search: false, read_links: false }) });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"content":"Hel"');
    const sent = seen.find((x) => x.path === "/v1/chat/completions")!;
    expect(sent.auth).toBe("Bearer local-key-1");
    expect(sent.body?.model).toBe("coder-7b");
    expect(sent.body).not.toHaveProperty("web_search");
    expect(sent.body).not.toHaveProperty("read_links");
  });

  it("says what is missing instead of failing quietly", async () => {
    const { standalone } = await import("./standalone");
    const s = standalone([], null);
    const chat = await s.fetch("/api/chat", { method: "POST", body: JSON.stringify({ model: "gtr-1-mini-chat", messages: [] }) });
    expect(chat.status).toBe(404);
    expect(((await chat.json()) as { error: string }).error).toMatch(/No provider key/);
    const search = (await (await s.fetch("/api/tools", { method: "POST", body: JSON.stringify({ tool: "web_search", args: { query: "x" } }) })).json()) as { output: string; failed: boolean };
    expect(search.failed).toBe(true);
    expect(search.output).toMatch(/EXA_API_KEY/);
    const page = (await (await s.fetch("/api/tools", { method: "POST", body: JSON.stringify({ tool: "fetch_url", args: { url: `${base}/v1/models` } }) })).json()) as { output: string; failed: boolean };
    expect(page).toEqual({ output: expect.stringMatching(/public/), failed: true });
    const other = await s.fetch("/api/summary", { method: "POST", body: "{}" });
    expect(other.status).toBe(404);
    expect(((await other.json()) as { error: string }).error).toMatch(/needs a NeuralGTR server/);
  });
});
