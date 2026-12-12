// A stand-in for NeuralGTR Desktop's bridge (window.neuralgtrDesktop, desktop/src/preload.cts) for the README demo
// (docs/product/web.md#readme-images), run in headless Chrome before the page's own scripts. It plays sample data: a
// computer with 16 GB, the first run downloading and starting a local model, and a Code session that fixes two failing
// tests. Nothing is downloaded, run or sent to a model; every other call answers "not in the demo".
(() => {
  const GB = 1e9;
  const listeners = new Map();
  const emit = (channel, data) => (listeners.get(channel) ?? []).forEach((fn) => fn(data));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ok = (value) => ({ ok: true, value });

  // ---- local models ----
  const fit = { level: "fits", need: 7.4 * GB, memory: 16 * GB, gpu: true };
  const pick = { repo: "unsloth/Qwen3.5-9B-GGUF", name: "Qwen3.5 9B", quant: "Q4_K_M", size: 5.68 * GB };
  let download = { status: "idle" };
  const installed = () => ({ id: "qwen3.5-9b", name: pick.name, path: "~/Library/Application Support/NeuralGTR/models/Qwen3.5-9B-Q4_K_M.gguf", size: pick.size, managed: true, repo: pick.repo, quant: pick.quant, engine: "llama", fit, context: 32768, offered: true, drafts: "predicts", running: null });
  // The website's screenshots start with the model already downloaded and running (window.__standIn, screenshots.mjs).
  let model = window.__standIn?.modelReady ? { ...installed(), running: { ready: true } } : null;
  const status = () => ({
    server: "/Applications/NeuralGTR.app/Contents/Resources/llama/llama-server",
    hardware: { platform: "darwin", arch: "arm64", memory: 16 * GB, cpus: 10, gpu: { name: "Apple M4", vram: 16 * GB, unified: true }, freeDisk: 240 * GB },
    gateway: { url: "http://127.0.0.1:39281/v1", key: "demo" },
    models: model ? [model] : [],
    found: [],
    mlx: { available: true, installed: false, outdated: false },
    settings: { idleMinutes: 15 },
    suggestions: [{ ...pick, fit, recommended: true, score: null, top: true }],
    download,
  });
  const getModel = async () => {
    download = { status: "preparing", id: 1, label: pick.name };
    emit("local-models:progress", download);
    await wait(500);
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      download = { status: "downloading", id: 1, label: pick.name, quant: pick.quant, done: (pick.size * i) / steps, total: pick.size };
      emit("local-models:progress", download);
      await wait(110);
    }
    download = { status: "idle" };
    emit("local-models:progress", download);
    model = installed();
    emit("local-models:changed", null);
  };
  const startModel = async () => {
    await wait(700);
    model = { ...model, running: { ready: true } };
    emit("local-models:changed", null);
  };

  // ---- Code ----
  const project = { id: "p-slugify", name: "slugify", root: "~/dev/slugify", network: true, addedAt: Date.now() - 864e5 };
  const before = `export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-");
}
`;
  const after = `export function slugify(text) {
  return text
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
`;
  const failing = `▶ slugify
  ✔ lowercases words (0.4ms)
  ✖ drops accents (0.6ms)
    'cafe-creme' !== 'caf--cr-me'
  ✖ joins repeated separators (0.2ms)
    'hello-world' !== 'hello---world-'
ℹ tests 3
ℹ pass 1
ℹ fail 2`;
  const passing = `▶ slugify
  ✔ lowercases words (0.4ms)
  ✔ drops accents (0.3ms)
  ✔ joins repeated separators (0.2ms)
ℹ tests 3
ℹ pass 3
ℹ fail 0`;
  let seq = 1;
  const sessions = {};
  const event = (ev) => emit("agent:event", { ...ev, seq: ++seq });
  const id = () => Math.random().toString(36).slice(2, 10);
  const say = (text, calls = []) => ({ kind: "assistant", id: id(), text, calls, at: Date.now() });
  const call = (name, args) => ({ id: id(), name, arguments: JSON.stringify(args) });
  const result = (c, extra) => ({ kind: "tool", id: id(), callId: c.id, name: c.name, args: JSON.parse(c.arguments), status: "done", output: "", ...extra });

  const play = async (sid, text) => {
    const s = sessions[sid];
    const items = [...s.items, { kind: "user", id: id(), text, at: Date.now() }];
    const put = (more, from = s.items.length) => {
      items.push(...more);
      s.items = [...items];
      event({ type: "session.changed", id: sid, change: { updatedAt: Date.now() }, items: { from, items: items.slice(from) } });
    };
    event({ type: "run.changed", id: sid, run: { pending: null, queue: [] } });
    put([]);
    await wait(900);
    const test1 = call("run_command", { command: "node --test" });
    put([say("I'll run the tests first to see what fails.", [test1])]);
    await wait(700);
    put([result(test1, { output: failing, exitCode: 1 })]);
    await wait(800);
    const read = call("read_file", { path: "src/slugify.js" });
    put([say("", [read])]);
    await wait(500);
    put([result(read, { output: before })]);
    await wait(900);
    const fix = call("edit_file", { path: "src/slugify.js", old_text: before, new_text: after });
    put([say("Accents are replaced instead of dropped, and each separator becomes its own dash. I'll strip the accents first and join runs of separators.", [fix])]);
    await wait(900);
    put([result(fix, { output: "Edited src/slugify.js", edit: { path: "src/slugify.js", before, after } })]);
    await wait(600);
    const test2 = call("run_command", { command: "node --test" });
    put([say("", [test2])]);
    await wait(700);
    put([result(test2, { output: passing, exitCode: 0 })]);
    await wait(500);
    const words = "All 3 tests pass now. In `src/slugify.js`, `slugify` first splits accented letters and drops the accent marks, so **café crème** becomes `cafe-creme`, then turns each run of other characters into one dash and trims dashes at the ends.".split(/(?<= )/);
    const reply = say("");
    put([reply]);
    for (let i = 1; i <= words.length; i++) {
      const at = items.length - 1;
      items[at] = { ...reply, text: words.slice(0, i).join("") };
      put([], at);
      await wait(45);
    }
    event({ type: "run.changed", id: sid, run: null });
  };

  const handlers = {
    "account:status": () => ({ status: "signed-out", server: "https://neuralgtr.com", error: null, keychain: true }),
    "agent:providers-get": () => ({ providers: null, search: null, keychain: true }),
    "agent:providers": () => null,
    "agent:config": () => null,
    "agent:snapshot": () => ({ loaded: true, sessions, running: {}, automations: [], seq }),
    "agent:command": (cmd) => {
      if (cmd.type === "session.create") {
        sessions[cmd.session.id] = cmd.session;
        event({ type: "session.put", session: cmd.session });
      } else if (cmd.type === "session.send") void play(cmd.id, cmd.text);
      else if (cmd.type === "session.set" && sessions[cmd.id]) {
        Object.assign(sessions[cmd.id], cmd.set);
        event({ type: "session.changed", id: cmd.id, change: cmd.set });
      }
      return null;
    },
    "code:projects": () => [project],
    "code:info": () => ({ sandbox: true, platform: "darwin" }),
    "code:editors": () => [],
    "code:custom": () => ({ commands: [], skills: [], agents: [] }),
    "code:managed-policy": () => ({ policy: null, path: "" }),
    "local-models:status": () => status(),
    "local-models:download": async () => (await getModel(), { id: model.id }),
    "local-models:start": () => startModel(),
    "local-api:status": () => ({ state: { status: "off" }, on: false, port: 1234, key: "demo", origins: [], url: "http://127.0.0.1:1234/v1", keychain: true }),
    "anywhere:get": () => ({ on: false, awake: true, trust: "ask" }),
    "phone:list": () => ({ phones: [], relay: "https://neuralgtr.com", keychain: true, listed: false, account: null }),
  };

  window.neuralgtrDesktop = {
    platform: "darwin",
    call: async (channel, arg) => {
      const h = handlers[channel];
      if (!h) return { ok: false, error: "not in the demo" };
      return ok(await h(arg));
    },
    on: (channel, fn) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn);
      return () => listeners.get(channel).delete(fn);
    },
  };
})();
