/**
 * `ngtr models serve | pull | search | local | create | share` (docs/product/local-models.md#running-on-a-server): the desktop app's local
 * models without the app, on a server or in a container. The model list, downloads and the gateway are local-core.ts,
 * the same code the app runs; the local API in front of it is local-api.ts with the server's settings
 * (`serverSettings` in local-api-rules.ts: loopback unless --host and --allow-network say otherwise, always the key).
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

import { applyNetwork, loadNetworkSettings } from "@/lib/network/corporate";

import { cleanOptions, type CustomOptions } from "@/lib/models/local-custom";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";
import { LocalApi } from "../src/local-api.js";
import { DEFAULT_PORT, keyOk, serverSettings } from "../src/local-api-rules.js";
import { createLocalCore, findLlamaServer, type LocalCore } from "../src/local-core.js";
import { SHARED_EXT } from "../src/local-custom.js";
import { importCommand } from "./convert.js";
import { enginesIn } from "../src/local-engines.js";
import type { DownloadState } from "../src/local-download-machine.js";

const say = translator("ngtr.serve", ngtrLocale);

/** The words after `ngtr models` this file answers; the others are ngtr.ts's. */
export const LOCAL_SUBCOMMANDS = new Set(["serve", "pull", "search", "local", "create", "share", "engine", "import"]);

interface Flags {
  words: string[];
  data: string;
  host: string;
  port: string;
  allowNetwork: boolean;
  origins: string[];
  idle: string | null;
  file: string | null;
  force: boolean;
  fresh: boolean;
  /** `engine install --no-check`: no GPU here to check with (a Docker image's build). */
  check: boolean;
  help: boolean;
  /** `create`: the base, the instructions, the adapter with its strength, and settings as `name=value`. */
  from: string | null;
  system: string | null;
  systemFile: string | null;
  adapter: string | null;
  strength: string | null;
  set: string[];
  /** `share`: where the file goes. */
  out: string | null;
}

class Refused extends Error {}
const refuse = (text: string): never => {
  throw new Refused(text);
};

/** The data folder of `ngtr models serve` when no --data names one: NEURALGTR_DATA, else `~/.neuralgtr/local`. */
export const defaultDataDir = (env: NodeJS.ProcessEnv) => env.NEURALGTR_DATA || path.join(os.homedir(), ".neuralgtr", "local");

/** Options, each with its environment variable for a service or a container; a flag wins. */
export function parseFlags(argv: string[], env: NodeJS.ProcessEnv): Flags {
  const f: Flags = {
    words: [],
    data: defaultDataDir(env),
    host: env.NEURALGTR_HOST || "127.0.0.1",
    port: env.NEURALGTR_PORT || String(DEFAULT_PORT),
    allowNetwork: env.NEURALGTR_ALLOW_NETWORK === "1",
    origins: (env.NEURALGTR_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    idle: env.NEURALGTR_IDLE_MINUTES || null,
    file: null,
    force: false,
    fresh: false,
    check: true,
    help: false,
    from: null,
    system: null,
    systemFile: null,
    adapter: null,
    strength: null,
    set: [],
    out: null,
  };
  let originsGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => argv[++i] ?? refuse(say("needsValue", { flag: a }));
    if (a === "--data") f.data = value();
    else if (a === "--host") f.host = value();
    else if (a === "--port") f.port = value();
    else if (a === "--allow-network") f.allowNetwork = true;
    else if (a === "--origin") {
      // Given on the command line, the list is theirs: the environment's isn't added to it.
      if (!originsGiven) f.origins = [];
      originsGiven = true;
      f.origins.push(value());
    } else if (a === "--idle-minutes") f.idle = value();
    else if (a === "--file") f.file = value();
    else if (a === "--from") f.from = value();
    else if (a === "--system") f.system = value();
    else if (a === "--system-file") f.systemFile = value();
    else if (a === "--adapter") f.adapter = value();
    else if (a === "--strength") f.strength = value();
    else if (a === "--set") f.set.push(value());
    else if (a === "--out") f.out = value();
    else if (a === "--force") f.force = true;
    else if (a === "--new") f.fresh = true;
    else if (a === "--no-check") f.check = false;
    else if (a === "-h" || a === "--help") f.help = true;
    else if (a.startsWith("-")) refuse(say("unknownFlag", { flag: a }));
    else f.words.push(a);
  }
  return f;
}

export const keyFile = (data: string) => path.join(data, "api-key");
/** The optional GPU engines: NEURALGTR_ENGINES (a Docker image keeps them outside the data volume), else `<data>/engines`. */
const enginesDir = (f: Flags) => process.env.NEURALGTR_ENGINES || path.join(f.data, "engines");

/**
 * The server's key, made on first use and kept in `<data>/api-key` for its owner only. A file others can read is
 * refused, as SSH refuses such keys (on Windows the folder's permissions decide). `fresh` makes another.
 */
export function serverKey(data: string, fresh = false): string {
  const file = keyFile(data);
  mkdirSync(data, { recursive: true, mode: 0o700 });
  if (fresh || !existsSync(file)) {
    const key = `ngtr-local-${randomBytes(32).toString("base64url")}`;
    writeFileSync(file, `${key}\n`, { mode: 0o600 });
    return key;
  }
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) refuse(say("keyOpen", { file }));
  const key = readFileSync(file, "utf8").trim();
  if (!keyOk(key)) refuse(say("keyBad", { file }));
  return key;
}

const gb = (n: number) => (n / 1e9).toFixed(1);

function core(f: Flags, idleMinutes?: number): LocalCore {
  mkdirSync(f.data, { recursive: true, mode: 0o700 });
  let shown = "";
  return createLocalCore({
    dataDir: () => f.data,
    locale: ngtrLocale,
    llamaServer: () => findLlamaServer(process.env.NEURALGTR_LLAMA_SERVER || null),
    engines: enginesIn(() => enginesDir(f), ngtrLocale),
    mlx: null,
    changed: () => undefined,
    progress: (d: DownloadState) => {
      // One line, rewritten while it downloads, on a terminal; nothing for a log.
      if (d.status !== "downloading" || !process.stderr.isTTY) return;
      const line = say("progress", { label: d.label, done: gb(d.done), total: gb(d.total) });
      if (line !== shown) process.stderr.write(`\r${line}`);
      shown = line;
    },
    askTooBig: async ({ name, size, fit }) => {
      const values = { name, need: Math.ceil(fit.need / 1e9), memory: Math.round(fit.memory / 1024 ** 3), size: Math.ceil(size / 1e9) };
      if (f.force) return true;
      if (!process.stdin.isTTY) refuse(say("tooBigRefused", values));
      const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
      try {
        return /^y(es)?$/i.test((await rl.question(say("tooBigAsk", values))).trim());
      } finally {
        rl.close();
      }
    },
    idleMinutes,
  });
}

async function serve(f: Flags): Promise<void> {
  let idle: number | undefined;
  if (f.idle !== null) {
    idle = Number(f.idle);
    if (!/^\d+$/.test(f.idle) || idle > 1440) refuse(say("badIdle"));
  }
  const settings = serverSettings({ host: f.host, port: Number(f.port), allowNetwork: f.allowNetwork, origins: f.origins, key: serverKey(f.data) });
  if ("error" in settings) {
    refuse(
      {
        host: say("badHost", { value: settings.value ?? "" }),
        network: say("needsAllowNetwork", { value: settings.value ?? "" }),
        port: say("badPort"),
        origin: say("badOrigin", { value: settings.value ?? "" }),
        key: say("keyBad", { file: keyFile(f.data) }),
      }[settings.error],
    );
    return;
  }
  const c = core(f, idle);
  if (!enginesIn(() => enginesDir(f), ngtrLocale).current() && !findLlamaServer(process.env.NEURALGTR_LLAMA_SERVER || null)) refuse(say("noServer"));
  // Loads and unloads, said once each; never a request's text or the key.
  const states = new Map<string, string>();
  const log = (line: string) => process.stderr.write(`${new Date().toISOString()} ${line}\n`);
  const watch = () => {
    for (const m of c.load()) {
      const now = c.runner.state(m.id) ?? "off";
      if ((states.get(m.id) ?? "off") !== now) log(now === "loading" ? say("loading", { id: m.id }) : now === "ready" ? say("ready", { id: m.id }) : say("unloaded", { id: m.id }));
      states.set(m.id, now);
    }
  };
  // The runner says that something changed; the list says what.
  const timer = setInterval(watch, 1000);
  const words = (reason: string) =>
    ({ host: say("refused.host"), origin: say("refused.origin"), key: say("refused.key"), path: say("refused.path"), method: say("refused.method") })[reason] ?? say("refused.key");
  const api = new LocalApi({ gateway: () => c.runner.gateway, models: c.apiModels, changed: () => undefined, words: { notAllowed: words, down: () => say("down") } });
  await c.hardware();
  await c.runner.listen();
  await api.apply(settings);
  const state = api.status;
  if (state.status !== "on") {
    c.close();
    clearInterval(timer);
    refuse(state.status === "failed" && state.error === "in-use" ? say("portInUse", { port: settings.port }) : say("couldNotListen", { detail: state.status === "failed" ? state.detail : "" }));
  }
  const shownHost = settings.host?.includes(":") ? `[${settings.host}]` : settings.host;
  process.stderr.write(say("serving", { url: `http://${shownHost}:${settings.port}/v1`, count: c.load().length, file: keyFile(f.data), data: f.data }));
  const stop = () => {
    clearInterval(timer);
    void api.close();
    c.close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

async function pull(f: Flags): Promise<void> {
  const [what, ...more] = f.words;
  if (!what || more.length) refuse(say("pullUsage"));
  const repo = /^https?:\/\//i.test(what) ? undefined : what;
  const c = core(f);
  const id = await c.startDownload(repo ? { repo, ...(f.file ? { file: f.file } : {}) } : { url: what });
  if (process.stderr.isTTY) process.stderr.write("\n");
  c.close();
  const d = c.download;
  if (!id) return refuse(d.status === "failed" ? d.error : say("cancelled"));
  const m = c.load().find((x) => x.id === id)!;
  process.stdout.write(say("pulled", { id, name: m.name, size: gb(m.size) }));
}

async function search(f: Flags): Promise<void> {
  const query = f.words.join(" ").trim();
  const c = core(f);
  const found = await c.search(query, "llama");
  c.close();
  if (!found.length) return void process.stdout.write(say("noResults"));
  for (const r of found) process.stdout.write(say("result", { repo: r.repo, size: r.size ? gb(r.size) : "?", fit: r.fit?.level ?? "unknown" }));
}

async function local(f: Flags): Promise<void> {
  const [sub, what, ...more] = f.words;
  const c = core(f);
  try {
    if (sub === undefined || sub === "list") {
      const s = await c.status();
      if (!s.models.length) return void process.stdout.write(say("noModels"));
      for (const m of s.models) process.stdout.write(say("modelLine", { id: m.id, size: gb(m.size), quant: m.quant ?? "", fit: m.fit.level, job: m.jobs[0] }));
      return;
    }
    if (sub === "remove") {
      if (!what || more.length) refuse(say("removeUsage"));
      process.stdout.write((await c.remove(what)) ? say("removed", { id: what }) : say("noSuch", { id: what }));
      return;
    }
    if (sub === "key") {
      if (what) refuse(say("keyUsage"));
      // Shown only when asked for, on stdout so it can be piped into a secret store.
      process.stdout.write(`${serverKey(f.data, f.fresh)}\n`);
      if (f.fresh) process.stderr.write(say("newKey"));
      return;
    }
    refuse(say("localUsage"));
  } finally {
    c.close();
  }
}

/** The settings of `--set`, by the names the APIs use. */
const SET_NAMES: Record<string, keyof CustomOptions> = { temperature: "temperature", top_p: "topP", top_k: "topK", min_p: "minP", repeat_penalty: "repeatPenalty", max_tokens: "maxTokens" };

/** `ngtr models create`: one of the user's own models, from options or from a file somebody shared. */
async function create(f: Flags): Promise<void> {
  const name = f.words.join(" ").trim();
  if (f.file ? false : !name || !f.from) refuse(say("createUsage"));
  const options: Record<string, number> = {};
  for (const s of f.set) {
    const [, key, n] = /^([a-z_]+)=(.+)$/.exec(s) ?? [];
    const value = key && Object.hasOwn(SET_NAMES, key) ? cleanOptions({ [SET_NAMES[key]]: Number(n) }) : null;
    if (!value) refuse(say("badSet", { value: s, names: Object.keys(SET_NAMES).join(", ") }));
    Object.assign(options, value);
  }
  const c = core(f);
  try {
    const shared = f.file ? await c.openShared(path.resolve(f.file)) : null;
    const base = f.from ?? shared?.base;
    if (!base) refuse(say("baseMissing", { name: shared!.wants!.name, repo: shared!.wants!.repo ?? "none" }));
    const system = f.systemFile ? readFileSync(f.systemFile, "utf8") : f.system;
    const adapter = f.adapter ? c.holdAdapter(path.resolve(f.adapter)) : shared?.adapter;
    const id = await c.saveCustom({
      name: name || shared?.name,
      base,
      system: system ?? shared?.system,
      options: { ...shared?.options, ...options },
      scale: f.strength === null ? shared?.scale : Number(f.strength),
      ...(adapter ? { adapter: adapter.token } : {}),
    });
    const made = c.find(id);
    process.stdout.write(say("created", { id, name: made.name, base: base! }));
  } finally {
    c.close();
  }
}

async function share(f: Flags): Promise<void> {
  const [id, ...more] = f.words;
  if (!id || more.length) refuse(say("shareUsage"));
  const c = core(f);
  try {
    const { data } = await c.shareCustom(id);
    const file = path.resolve(f.out ?? `${id}.${SHARED_EXT}`);
    writeFileSync(file, data, { flag: "wx" });
    process.stdout.write(say("sharedTo", { file }));
  } finally {
    c.close();
  }
}

/** `ngtr models engine [install [name] [--no-check] | use <name|bundled> | remove <name>]`: the optional GPU engines. */
async function engine(f: Flags): Promise<void> {
  const [sub, what, ...more] = f.words;
  const c = core(f);
  try {
    const st = (await c.status()).engines!;
    if (sub === undefined || sub === "list") {
      const o = st.offer;
      process.stdout.write(
        o.engine
          ? say("engine.offer", { engine: o.engine, gpu: o.gpu })
          : o.reason === "driver"
            ? say("engine.oldDriver", { gpu: o.gpu, driver: o.driver })
            : o.reason === "rocm"
              ? say("engine.needsRocm", { gpu: o.gpu })
              : say("engine.none"),
      );
      for (const e of st.engines) process.stdout.write(say("engine.line", { name: e.name, size: gb(e.size), state: e.installed ? (st.using === e.name ? "using" : "installed") : e.outdated ? "outdated" : "available" }));
      if (st.failed) process.stdout.write(say("engine.failed", { name: st.failed.name, log: st.failed.log.trim().split("\n").slice(-2).join(" ") }));
      return;
    }
    if (sub === "install") {
      if (more.length) refuse(say("engine.usage"));
      const name = what ?? st.offer.engine;
      if (!name) refuse(say("engine.noneToInstall"));
      await c.installEngine(name, f.check);
      if (process.stderr.isTTY) process.stderr.write("\n");
      const d = c.download;
      if (d.status === "failed") refuse(d.error);
      process.stdout.write(say("engine.installed", { name: name! }));
      return;
    }
    if (sub === "use") {
      if (!what || more.length) refuse(say("engine.usage"));
      await c.useEngine(what === "bundled" ? null : what);
      process.stdout.write(say("engine.using", { name: what! }));
      return;
    }
    if (sub === "remove") {
      if (!what || more.length) refuse(say("engine.usage"));
      await c.removeEngine(what);
      process.stdout.write(say("engine.removed", { name: what! }));
      return;
    }
    refuse(say("engine.usage"));
  } finally {
    c.close();
  }
}

/** `ngtr models <serve|pull|search|local|create|share|engine|import> ...`; exits 2 with the reason in words when something is refused. */
export async function localModelsCommand(argv: string[]): Promise<void> {
  try {
    const [sub, ...rest] = argv;
    // Safetensors weights to a GGUF (cli/convert.ts), with options of its own. llama-quantize is found beside the
    // llama-server in use: NEURALGTR_LLAMA_SERVER, a checkout's build/llama/<arch> (npm run llama), or one installed.
    if (sub === "import") {
      applyNetwork(loadNetworkSettings());
      const bundled = path.join(path.dirname(process.argv[1] ?? "."), "..", "llama", process.arch, process.platform === "win32" ? "llama-server.exe" : "llama-server");
      process.exitCode = await importCommand(rest, {
        data: parseFlags([], process.env).data,
        llamaServer: findLlamaServer(process.env.NEURALGTR_LLAMA_SERVER || null) ?? findLlamaServer(bundled),
        add: (data, file, from) => core(parseFlags(["--data", data], process.env)).addFile(file, from),
      });
      return;
    }
    const f = parseFlags(rest, process.env);
    if (f.help) return void process.stdout.write(say("help"));
    // Corporate networks: the proxy and certificates for Hugging Face (docs/operations/corporate-networks.md).
    applyNetwork(loadNetworkSettings());
    if (sub === "serve") {
      if (f.words.length) refuse(say("serveUsage"));
      return await serve(f);
    }
    if (sub === "pull") return await pull(f);
    if (sub === "search") return await search(f);
    if (sub === "create") return await create(f);
    if (sub === "share") return await share(f);
    if (sub === "engine") return await engine(f);
    return await local(f);
  } catch (e) {
    process.stderr.write(`ngtr: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  }
}
