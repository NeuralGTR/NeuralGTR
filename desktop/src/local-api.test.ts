/** The local API in front of the real gateway and a fake engine process (test/fake-engine.mjs), with real requests. */

import { request } from "node:http";
import { createServer } from "node:net";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LocalApi } from "./local-api";
import type { ApiSettings } from "./local-api-rules";
import { LocalRunner } from "./local-runner";

const ENGINE = path.join(import.meta.dirname, "test", "fake-engine.mjs");
const KEY = `ngtr-local-${"k".repeat(43)}`;
let runner: LocalRunner;
let api: LocalApi;
let port = 0;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeEach(async () => {
  runner = new LocalRunner({
    launch: async () => ({ file: process.execPath, args: (p) => [ENGINE, String(p)], env: {}, need: 1, budget: 10 }),
    models: () => [{ id: "a", context: 4096 }, { id: "e", context: 512 }, { id: "l", context: 4096 }],
    kind: (id) => ({ engine: "llama", jobs: id === "e" ? ["embed"] : id === "l" ? ["listen"] : ["chat"] }),
    idleMs: () => 0,
    changed: () => undefined,
    words: { busy: () => "busy", stopped: () => "stopped", slow: () => "slow", unknown: () => "unknown", cannot: (what) => `cannot: ${what}` },
  });
  await runner.listen();
  api = new LocalApi({
    gateway: () => runner.gateway,
    models: () => [
      { id: "a", name: "Model A", context: 4096, engine: "mlx", jobs: ["chat"] },
      { id: "e", name: "Embedder", context: 512, engine: "llama", jobs: ["embed"] },
    ],
    changed: () => undefined,
    words: { notAllowed: (r) => `not allowed: ${r}`, down: () => "down" },
  });
  port = await freePort();
});
afterEach(async () => {
  await api.close();
  runner.close();
});

const settings = (over: Partial<ApiSettings> = {}): ApiSettings => ({ on: true, port, key: KEY, origins: ["https://app.example"], ...over });
const call = (p: string, init: RequestInit = {}) =>
  fetch(`http://127.0.0.1:${port}${p}`, { method: "POST", ...init, headers: { authorization: `Bearer ${KEY}`, ...(init.headers as Record<string, string>) } });

describe("the local API", () => {
  it("is closed until turned on, and closes again when turned off", async () => {
    await api.apply(settings({ on: false }));
    expect(api.status).toEqual({ status: "off" });
    await expect(call("/v1/models", { method: "GET" })).rejects.toThrow();
    await api.apply(settings());
    expect(api.status).toMatchObject({ status: "on", port });
    await api.apply(settings({ on: false }));
    await expect(call("/v1/models", { method: "GET" })).rejects.toThrow();
  });

  it("loads the model a request names and passes the answer back, with the gateway's key and not the caller's", async () => {
    await api.apply(settings());
    const r = await call("/v1/chat/completions", { body: JSON.stringify({ model: "a" }) });
    expect(r.status).toBe(200);
    expect(JSON.parse((await r.text()).split("\n")[0].slice(6))).toMatchObject({ model: "a", path: "/v1/chat/completions", auth: true });
    expect(runner.state("a")).toBe("ready");
  });

  it("lists each model with the paths it answers, so a tool can pick a chat model in its format", async () => {
    await api.apply(settings());
    const list = (await (await call("/v1/models", { method: "GET" })).json()) as { data: { id: string; endpoints: string[]; context_length: number }[] };
    expect(list.data).toEqual([
      expect.objectContaining({ id: "a", context_length: 4096, endpoints: ["/v1/chat/completions", "/v1/completions", "/v1/messages", "/v1/messages/count_tokens"] }),
      expect.objectContaining({ id: "e", endpoints: ["/v1/embeddings"] }),
    ]);
  });

  it("answers Anthropic-style clients: the key as x-api-key, the model list in their format", async () => {
    await api.apply(settings());
    const list = await call("/v1/models", { method: "GET", headers: { authorization: "", "x-api-key": KEY, "anthropic-version": "2023-06-01" } });
    expect(await list.json()).toMatchObject({ data: [{ type: "model", id: "a", display_name: "Model A" }, { id: "e" }] });
    const r = await call("/v1/messages", { headers: { authorization: "", "x-api-key": KEY }, body: JSON.stringify({ model: "a" }) });
    expect(JSON.parse((await r.text()).split("\n")[0].slice(6))).toMatchObject({ path: "/v1/messages" });
  });

  it("passes embeddings on, with the same key", async () => {
    await api.apply(settings());
    const r = await call("/v1/embeddings", { body: JSON.stringify({ model: "e", input: "hello" }) });
    expect(JSON.parse((await r.text()).split("\n")[0].slice(6))).toMatchObject({ model: "e", path: "/v1/embeddings", auth: true });
    expect((await call("/v1/embeddings", { headers: { authorization: "Bearer nope" }, body: "{}" })).status).toBe(401);
  });

  it("passes an uploaded recording on as the form it came in", async () => {
    await api.apply(settings());
    const form = new FormData();
    form.set("model", "l");
    form.set("response_format", "json");
    form.set("file", new Blob(["hello"]), "a.wav");
    expect(await (await call("/v1/audio/transcriptions", { body: form })).json()).toEqual({ text: " hello (any, true) " });
  });

  it.each<[string, RequestInit, number]>([
    ["a wrong key", { headers: { authorization: "Bearer nope" } }, 401],
    ["another site's page", { headers: { origin: "https://evil.example" } }, 403],
  ])("refuses %s and loads nothing", async (_name, init, status) => {
    await api.apply(settings());
    const r = await call("/v1/chat/completions", { ...init, body: JSON.stringify({ model: "a" }) });
    expect(r.status).toBe(status);
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    expect(runner.state("a")).toBeNull();
  });

  it("refuses a page that reached it through DNS rebinding (another host name), and loads nothing", async () => {
    await api.apply(settings());
    // fetch won't send another Host; a page's browser would.
    const status = await new Promise<number>((resolve, reject) => {
      const r = request({ host: "127.0.0.1", port, path: "/v1/chat/completions", method: "POST", headers: { host: `evil.example:${port}`, authorization: `Bearer ${KEY}` } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      r.on("error", reject);
      r.end(JSON.stringify({ model: "a" }));
    });
    expect(status).toBe(403);
    expect(runner.state("a")).toBeNull();
  });

  it("lets a listed page read the answer", async () => {
    await api.apply(settings());
    const pre = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: "OPTIONS", headers: { origin: "https://app.example" } });
    expect([pre.status, pre.headers.get("access-control-allow-origin")]).toEqual([204, "https://app.example"]);
    const r = await call("/v1/models", { method: "GET", headers: { origin: "https://app.example" } });
    expect(r.headers.get("access-control-allow-origin")).toBe("https://app.example");
  });

  it("says the port is taken instead of listening somewhere else", async () => {
    const taken = createServer().listen(port, "127.0.0.1");
    await new Promise((r) => taken.once("listening", r));
    try {
      await api.apply(settings());
      expect(api.status).toMatchObject({ status: "failed", port, error: "in-use" });
    } finally {
      taken.close();
    }
    // Trying again once it is free works.
    await api.apply(settings());
    expect(api.status).toMatchObject({ status: "on", port });
  });
});
