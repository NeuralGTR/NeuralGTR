/** The gateway and the engines behind it, with a real process per model (test/fake-engine.mjs) and real requests. */

import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { LocalJob } from "./local-jobs";
import { LocalRunner, type Launch } from "./local-runner";
import { decide, speak, transcribe } from "./local-use";

const ENGINE = path.join(import.meta.dirname, "test", "fake-engine.mjs");
const JOBS: Record<string, LocalJob> = { embed: "embed", voice: "speak", ears: "listen", judge: "decide" };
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
    models: () => ["a", "b", "mine", "tuned", "broken", "mlx", "embed", "voice", "ears", "judge"].map((id) => ({ id, context: 4096 })),
    kind: (id) => ({ engine: id === "mlx" ? "mlx" : "llama", jobs: [JOBS[id] ?? "chat"] }),
    custom: (id) => (id === "mine" ? { runs: "a", apply: (_p, b) => ({ ...b, hang: false, model: "seen" }) } : id === "tuned" ? { runs: "tuned", apply: (_p, b) => b } : null),
    idleMs: () => idleMs,
    changed: () => undefined,
    words: { busy: (ids) => `busy: ${ids}`, stopped: (log) => `stopped: ${log}`, slow: () => "slow", unknown: () => "unknown", cannot: (what) => `cannot: ${what}` },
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
    ["for a path it doesn't pass on", { model: "a" }, { path: "/realtime" }, 404],
    ["for speech from a chat model", { model: "a", input: "hi" }, { path: "/audio/speech" }, 400],
    ["for a chat from a speech model", { model: "voice" }, {}, 400],
    ["for a decision from a chat model", { model: "a" }, { path: "/systemone" }, 400],
    ["for a transcript that isn't a form", { model: "ears" }, { path: "/audio/transcriptions" }, 400],
    ["for the Responses API on an MLX model", { model: "mlx" }, { path: "/responses" }, 400],
    ["for embeddings from a chat model", { model: "a" }, { path: "/embeddings" }, 400],
    ["for embeddings from an MLX model", { model: "mlx" }, { path: "/embeddings" }, 400],
    ["for a chat from an embedding model", { model: "embed" }, {}, 400],
    ["for an Anthropic-style message to an embedding model", { model: "embed" }, { path: "/messages" }, 400],
  ])("refuses a request %s, and loads nothing", async (_name, body, o, status) => {
    await start();
    expect((await ask(body, o)).status).toBe(status);
    expect(launched).toEqual([]);
  });

  it("answers for a custom model on its base's engine, with what it adds to the request", async () => {
    await start();
    const base = await ask({ model: "a" }).then(first);
    expect(await ask({ model: "mine" }).then(first)).toMatchObject({ model: "seen", pid: base.pid });
    expect([launched, runner.state("mine")]).toEqual([["a"], "ready"]);
    await runner.stop("mine");
    expect(runner.state("a")).toBeNull();
  });

  it("sets an adapter's strength before the model is ready, and doesn't start a model whose adapter failed", async () => {
    await start({ tuned: { adapterScale: 0.5 }, b: { adapterScale: 9 } });
    expect((await ask({ model: "tuned" }).then(first)) as unknown).toMatchObject({ adapters: [{ id: 0, scale: 0.5 }] });
    expect((await ask({ model: "b" })).status).toBe(503);
    await vi.waitFor(() => expect(runner.state("b")).toBeNull());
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

  it("passes embeddings on to an embedding model's engine", async () => {
    await start();
    expect(await ask({ model: "embed", input: ["hello"] }, { path: "/embeddings" }).then(first)).toMatchObject({ model: "embed", path: "/v1/embeddings", auth: true });
  });

  describe("speech, transcription and decisions", () => {
    const said = async (r: Response) => JSON.parse((await r.text()).slice(4)) as { voice?: string; model: string; auth: boolean };
    const form = (over: Record<string, string> = {}) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ model: "ears", ...over })) f.set(k, v);
      f.set("file", new Blob(["hello"]), "a.wav");
      return f;
    };
    const send = (f: FormData) => fetch(`${runner.gateway!.url}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${runner.gateway!.key}` }, body: f });

    it.each([
      ["one of the model's voices", "bm_george", "bm_george"],
      ["the model's own voice for one of OpenAI's names, which apps send because they must", "alloy", undefined],
      ["an unknown name as it is, for the engine to refuse", "nobody", "nobody"],
    ])("speaks with %s", async (_name, voice, sent) => {
      await start();
      const r = await ask({ model: "voice", input: "Hi", voice }, { path: "/audio/speech" });
      expect(r.headers.get("content-type")).toBe("audio/wav");
      const got = await said(r);
      expect([got.model, got.voice, got.auth]).toEqual(["voice", sent, true]);
    });

    it("transcribes an uploaded recording as JSON, or as plain text when asked", async () => {
      await start();
      expect(await (await send(form({ language: "de" }))).json().catch(() => null)).toEqual({ error: expect.anything() });
      expect(await (await send(form({ language: "de", response_format: "json" }))).json()).toEqual({ text: " hello (de, true) " });
      const plain = await send(form({ response_format: "text" }));
      expect([plain.headers.get("content-type"), await plain.text()]).toEqual(["text/plain; charset=utf-8", " hello (any, true) "]);
    });

    it("refuses a recording for a model that doesn't transcribe, and loads nothing", async () => {
      await start();
      expect((await send(form({ model: "a" }))).status).toBe(400);
      expect(launched).toEqual([]);
    });

    it("serves NeuralGTR's own requests: voices, speech, a transcript and answers in order", async () => {
      await start();
      const g = runner.gateway!;
      expect(await runner.voices("voice")).toEqual(["af_heart", "bm_george"]);
      expect(new TextDecoder().decode(await speak(g, "voice", { text: "Hi", voice: "af_heart" }))).toContain('"voice":"af_heart"');
      expect(await transcribe(g, "ears", { audio: new TextEncoder().encode("hello"), language: "fr" })).toBe("hello (fr, true)");
      const answers = await decide(g, "judge", {
        state: "Charged twice.",
        questions: [
          { type: "noul", ask: "Angry?" },
          { type: "choice", ask: "Team?", options: ["billing", "billing ", "technical"] },
          { type: "score", ask: "Urgent?", options: ["later", "now"] },
        ],
      });
      expect(answers).toEqual([{ type: "noul", noul: 0.9 }, { type: "choice", asked: { billing: null, technical: null } }, { type: "score", asked: ["later", "now"] }]);
    });

    it.each<[string, () => Promise<unknown>]>([
      ["no text to speak", () => speak(runner.gateway!, "voice", { text: " " })],
      ["audio that isn't bytes", () => transcribe(runner.gateway!, "ears", { audio: "/etc/passwd" })],
      ["a choice of one", () => decide(runner.gateway!, "judge", { state: "x", questions: [{ type: "choice", ask: "?", options: ["a", "a"] }] })],
      ["a kind of question that doesn't exist", () => decide(runner.gateway!, "judge", { state: "x", questions: [{ type: "essay", ask: "?" }] })],
      ["no questions", () => decide(runner.gateway!, "judge", { state: "x", questions: [] })],
    ])("refuses %s before it asks the model", async (_name, run) => {
      await start();
      await expect(run()).rejects.toThrow("Invalid request.");
      expect(launched).toEqual([]);
    });
  });

  describe("Anthropic-style requests to an MLX model, translated", () => {
    const message = { model: "mlx", max_tokens: 50, system: [{ type: "text", text: "Be brief." }], messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }] };
    type Said = { model: string; messages: { role: string; content: unknown }[]; tools?: unknown; auth: boolean };

    it("answers a message whole, in Anthropic's format, from the engine's chat completion", async () => {
      await start({ mlx: { alias: "default_model" } });
      const r = await ask(message, { path: "/messages" });
      const got = (await r.json()) as { type: string; model: string; content: { type: string; text: string }[]; stop_reason: string; usage: object };
      expect(got).toMatchObject({ type: "message", model: "mlx", stop_reason: "end_turn", usage: { input_tokens: 20, output_tokens: 3 } });
      const said = JSON.parse(got.content[0].text) as Said;
      expect(said).toMatchObject({ model: "default_model", auth: true, messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Hi" }] });
    });

    it("streams a message as Anthropic's events, even when the engine's lines arrive cut in two", async () => {
      await start({ mlx: { alias: "default_model" } });
      const text = await (await ask({ ...message, stream: true }, { path: "/messages" })).text();
      const events = text.split("\n\n").filter(Boolean).map((e) => ({ name: /^event: (.+)$/m.exec(e)?.[1], data: JSON.parse(/^data: (.+)$/m.exec(e)![1]) as { delta?: { text?: string } } }));
      expect(events.map((e) => e.name)).toEqual(["message_start", "content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
      const said = JSON.parse(events.filter((e) => e.name === "content_block_delta").map((e) => e.data.delta?.text).join("")) as Said;
      expect(said.messages.at(-1)).toEqual({ role: "user", content: "Hi" });
      expect(events[5].data).toMatchObject({ delta: { stop_reason: "max_tokens" }, usage: { input_tokens: 20, output_tokens: 3 } });
    });

    it("passes tools and the model's tool call through, whole and streamed", async () => {
      await start();
      const tools = { tools: [{ name: "search", description: "Search", input_schema: { type: "object" } }], tool_choice: { type: "any" } };
      const whole = (await (await ask({ ...message, ...tools }, { path: "/messages" })).json()) as { content: object[]; stop_reason: string };
      expect(whole).toMatchObject({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "call_1", name: "search", input: { q: "x" } }] });
      const text = await (await ask({ ...message, ...tools, stream: true }, { path: "/messages" })).text();
      expect(text).toContain('"content_block":{"type":"tool_use","id":"call_1","name":"search","input":{}}');
      expect(text).toContain('"delta":{"type":"input_json_delta","partial_json":"{\\"q\\":\\"x\\"}"}');
      expect(text).toContain('"stop_reason":"tool_use"');
    });

    it("counts a prompt's tokens with the engine", async () => {
      await start();
      expect(await (await ask(message, { path: "/messages/count_tokens" })).json()).toEqual({ input_tokens: 20 });
    });

    it("passes the engine's error back in Anthropic's shape", async () => {
      await start();
      const r = await ask({ ...message, max_tokens: -1 }, { path: "/messages" });
      expect([r.status, await r.json()]).toEqual([422, { type: "error", error: { type: "invalid_request_error", message: "max_tokens must be positive" } }]);
    });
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

  it("goes back to the bundled engine once when a GPU engine stops while loading, and says which one failed", async () => {
    const failed: string[] = [];
    let gpu = true;
    launched.length = 0;
    runner = new LocalRunner({
      // The GPU engine crashes; once told, the next launch is the bundled one.
      launch: async () => {
        launched.push(gpu ? "gpu" : "bundled");
        const crash = gpu;
        return {
          file: process.execPath,
          args: (port) => [ENGINE, String(port), ...(crash ? ["crash"] : [])],
          env: {},
          need: 6,
          budget: 10,
          onCrash: crash
            ? (log) => {
                failed.push(log);
                gpu = false;
              }
            : undefined,
        };
      },
      models: () => [{ id: "a", context: 4096 }],
      kind: () => ({ engine: "llama", jobs: ["chat"] }),
      idleMs: () => 0,
      changed: () => undefined,
      words: { busy: (ids) => `busy: ${ids}`, stopped: (log) => `stopped: ${log}`, slow: () => "slow", unknown: () => "unknown", cannot: (what) => `cannot: ${what}` },
    });
    await runner.listen();
    const r = await ask({ model: "a" });
    expect(r.status).toBe(200);
    expect((await first(r)).model).toBe("a");
    expect(launched).toEqual(["gpu", "bundled"]);
    expect(failed).toEqual([expect.stringMatching(/unknown model architecture/)]);
  });

  it("doesn't retry a bundled engine that stops while loading", async () => {
    await start({ broken: { crash: true } });
    expect((await ask({ model: "broken" })).status).toBe(503);
    expect(launched).toEqual(["broken"]);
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
