/** The gateway and the engines behind it, with a real process per model (test/fake-engine.mjs) and real requests. */

import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { LocalRunner, type Launch } from "./local-runner";

const ENGINE = path.join(import.meta.dirname, "test", "fake-engine.mjs");
const launched: string[] = [];
let idleMs = 0;
let runner: LocalRunner;

async function start(over: Partial<Record<string, Partial<Launch> & { crash?: boolean }>> = {}): Promise<void> {
  launched.length = 0;
  idleMs = 0;
  runner = new LocalRunner({
    launch: async (id) => {
      launched.push(id);
      const { crash, ...rest } = over[id] ?? {};
      return { file: process.execPath, args: (port) => [ENGINE, String(port), ...(crash ? ["crash"] : [])], env: {}, need: 6, budget: 10, ...rest };
    },
    models: () => ["a", "b", "broken", "mlx"].map((id) => ({ id, context: 4096 })),
    engine: (id) => (id === "mlx" ? "mlx" : "llama"),
    idleMs: () => idleMs,
    changed: () => undefined,
    words: { busy: (ids) => `busy: ${ids}`, stopped: (log) => `stopped: ${log}`, slow: () => "slow", unknown: () => "unknown", openaiOnly: () => "openai only" },
  });
  await runner.listen();
}
afterEach(() => runner.close());

const ask = (body: object | string, o: { key?: string; path?: string; signal?: AbortSignal } = {}) =>
  fetch(`${runner.gateway!.url}${o.path ?? "/chat/completions"}`, {
    method: "POST",
    headers: { authorization: `Bearer ${o.key ?? runner.gateway!.key}` },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: o.signal,
  });
const first = async (r: Response) => JSON.parse((await r.text()).split("\n")[0].slice(6)) as { model: string; path: string; pid: number; auth: boolean };

describe("the gateway", () => {
  it.each([
    ["without its key", { model: "a" }, { key: "wrong" }, 403],
    ["for a model that isn't here", { model: "/etc/passwd" }, {}, 404],
    ["with no model", {}, {}, 404],
    ["that isn't JSON", "{", {}, 400],
    ["for a path it doesn't pass on", { model: "a" }, { path: "/embeddings" }, 404],
    ["for an Anthropic-style message to an MLX model", { model: "mlx" }, { path: "/messages" }, 400],
  ])("refuses a request %s, and loads nothing", async (_name, body, o, status) => {
    await start();
    expect((await ask(body, o)).status).toBe(status);
    expect(launched).toEqual([]);
  });

  it("loads a model for its first requests, once, and answers them all", async () => {
    await start();
    const got = await Promise.all([ask({ model: "a" }).then(first), ask({ model: "a" }).then(first)]);
    expect(got[0]).toMatchObject({ model: "a", auth: true });
    expect(got[1].pid).toBe(got[0].pid);
    expect(launched).toEqual(["a"]);
    expect(runner.state("a")).toBe("ready");
  });

  it.each(["/completions", "/messages", "/messages/count_tokens", "/responses"])("passes %s on to the engine", async (p) => {
    await start();
    expect(await ask({ model: "a" }, { path: `${p}?beta=true` }).then(first)).toMatchObject({ model: "a", path: `/v1${p}`, auth: true });
  });

  it("calls an engine's model by the name it knows", async () => {
    await start({ a: { alias: "default_model" } });
    expect(await ask({ model: "a" }).then(first)).toMatchObject({ model: "default_model" });
  });

  it("says why a model couldn't load, and tries again on the next request", async () => {
    await start({ broken: { crash: true } });
    for (let i = 0; i < 2; i++) {
      const r = await ask({ model: "broken" });
      expect(r.status).toBe(503);
      expect(((await r.json()) as { error: { message: string } }).error.message).toMatch(/stopped: .*unknown model architecture/);
    }
    expect(launched).toEqual(["broken", "broken"]);
    expect(runner.state("broken")).toBeNull();
  });

  it("unloads the other model to make room, but never one that is answering", async () => {
    await start();
    const reader = new AbortController();
    const open = await ask({ model: "a", hang: true }, { signal: reader.signal });
    const refused = await ask({ model: "b" });
    expect([refused.status, ((await refused.json()) as { error: { message: string } }).error.message]).toEqual([503, "busy: a"]);
    // Stop in the chat: the reader leaves, and the model is free to go.
    reader.abort();
    await open.text().catch(() => undefined);
    await vi.waitFor(async () => expect((await ask({ model: "b" })).status).toBe(200));
    expect([runner.state("a"), runner.state("b")]).toEqual([null, "ready"]);
  });

  it("unloads an unused model, and the next request loads it again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      await start();
      idleMs = 60_000;
      const loading = runner.load("a");
      const tick = setInterval(() => undefined, 1e9); // keeps the fake clock's queue non-empty
      await vi.waitFor(async () => {
        vi.setSystemTime(Date.now() + 200);
        expect(runner.state("a")).toBe("ready");
      });
      await loading;
      vi.advanceTimersByTime(45_000);
      expect(runner.state("a")).toBe("ready");
      vi.advanceTimersByTime(30_000);
      expect(runner.state("a")).toBeNull();
      clearInterval(tick);
    } finally {
      vi.useRealTimers();
    }
    expect(await ask({ model: "a" }).then(first)).toMatchObject({ model: "a" });
    expect(launched).toEqual(["a", "a"]);
  });

  it("stops a model by hand while it loads", async () => {
    await start();
    const loading = runner.load("a");
    await vi.waitFor(() => expect(runner.state("a")).toBe("loading"));
    await Promise.all([expect(loading).rejects.toThrow("stopped"), runner.stop("a")]);
    expect(runner.state("a")).toBeNull();
  });
});
