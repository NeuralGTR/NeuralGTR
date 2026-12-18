/**
 * Local models (docs/product/local-models.md): GGUF files run by llama-server and, on Apple silicon, MLX models
 * run by MLX's server. The page offers each one in the picker as a local provider connection to the app's own gateway
 * (local-runner.ts), which loads a model when a request names it; nothing leaves the machine.
 *
 * Models come from the user's own disk (picked in the native dialog, or found in Ollama's and LM Studio's folders; used in
 * place) or are downloaded from Hugging Face into `<userData>/models` on the user's request. Weights are never bundled
 * with the app.
 *
 * Everything that touches the system or the network is here, in the main process: what this computer has
 * (memory, GPU, free disk), Hugging Face's search and file lists, and downloads. The page sends repository ids,
 * quantization names and model ids, never paths or file addresses it made up; the rules are in local-rules.ts.
 */

import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

import { BrowserWindow, app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { keychainAvailable, readSealed, writeSealed } from "./keychain.js";

import { localConnectionId } from "@/lib/models/local-label";
import { decodeDeviceConnections, encodeDeviceConnections } from "@/lib/models/providers";

import { systemLocale, translator } from "./i18n.js";
import { isAppUrl } from "./policy.js";
import { commandEnv } from "./code/rules.js";
import { readGguf, type GgufInfo } from "./gguf.js";
import { IDLE, busy, transition, type DownloadEvent, type DownloadState } from "./local-download-machine.js";
import { findModels, type FoundModel } from "./local-found.js";
import { MLX_BYTES, MLX_ENV, mlxArgs, mlxFiles, mlxFolder, mlxFolderName } from "./local-mlx-rules.js";
import { installMlx, mlxAvailable, mlxOutdated, mlxPython, removeMlx } from "./local-mlx.js";
import { LocalApi } from "./local-api.js";
import { changeFrom, settingsFrom, type ApiSettings } from "./local-api-rules.js";
import { LocalRunner, pathsFor, type Launch } from "./local-runner.js";
import { readChunk, speedOf, speedRequest, type Measured, type Speed } from "./local-speed.js";
import {
  contextFor,
  defaultGpu,
  draftFile,
  hfOrigin,
  httpProblem,
  fitOf,
  groupQuants,
  llamaArgs,
  memoryBudget,
  modelDownloadAllowed,
  modelIdFromName,
  needFor,
  parseNvidiaSmi,
  parseSearch,
  parseTree,
  notAModel,
  pickQuant,
  repoIdOk,
  resolveUrl,
  searchUrl,
  suggestions,
  estimateSize,
  type Engine,
  type Hardware,
  type Quant,
  type Weight,
} from "./local-rules.js";

export interface LocalModel {
  id: string;
  name: string;
  /** A GGUF file, or an MLX model's folder. */
  path: string;
  size: number;
  /** Downloaded into the app's folder (removing it deletes the file); else the user's own file. */
  managed: boolean;
  /** Missing: llama. */
  engine?: Engine;
  /** Where it came from, for downloads: the repository and quantization. */
  repo?: string;
  quant?: string;
  /** Its own prediction layers as a file beside it, to draft with (local-rules.ts `llamaArgs`). */
  draft?: { path: string; size: number };
  /** Speculative decoding turned off by the user. */
  slow?: boolean;
  /** Another app's file, used in place. */
  app?: FoundModel["app"];
  /** Started by hand though it looked too big here, so it is offered like the others from then on. */
  tried?: boolean;
  /** The last speed check here (local-speed.ts), with when it ran; dropped when a setting that changes it does. */
  speed?: Speed & { at: string };
}

/** Settings for every local model, in `<userData>/local-settings.json`. */
interface LocalSettings {
  /** Unload a model nobody asked for this many minutes; 0 keeps it loaded. */
  idleMinutes: number;
}
const IDLE_MINUTES = [5, 15, 30, 60, 0];

/** Where every Hugging Face URL points: the validated HF_ENDPOINT mirror when set, otherwise huggingface.co. Read once. */
const HF_ORIGIN = hfOrigin(process.env.HF_ENDPOINT) ?? "https://huggingface.co";

const t = translator("desktop.localModels", () => systemLocale(app.getPreferredSystemLanguages()));

/** A Hugging Face error status in words. */
function httpError(status: number): Error {
  switch (httpProblem(status)) {
    case "gated":
      return new Error(t("gated"));
    case "missing":
      return new Error(t("missing"));
    case "limited":
      return new Error(t("limited"));
    default:
      return new Error(t("httpFailed", { status }));
  }
}
const offline = () => new Error(t("offline"));
const stalled = () => new Error(t("stalled"));

const dir = () => path.join(app.getPath("userData"), "models");
const listFile = () => path.join(app.getPath("userData"), "local-models.json");
const settingsFile = () => path.join(app.getPath("userData"), "local-settings.json");

let download: DownloadState = IDLE;
let downloadAbort: AbortController | null = null;
let nextDownload = 1;

const send = (channel: string, data?: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, data);
};
const broadcast = () => send("local-models:changed");

function dispatch(e: DownloadEvent): DownloadState {
  const next = transition(download, e);
  if (next !== download) {
    download = next;
    send("local-models:progress", download);
  }
  return download;
}

function load(): LocalModel[] {
  try {
    const list = JSON.parse(readFileSync(listFile(), "utf8")) as LocalModel[];
    // A projector saved by an older build (it could download one as a model) can never load, so it isn't listed.
    return Array.isArray(list) ? list.filter((m) => existsSync(m.path) && !notAModel(m.path)) : [];
  } catch {
    return [];
  }
}
const save = (list: LocalModel[]) => writeFileSync(listFile(), JSON.stringify(list, null, 2));
const find = (id: unknown): LocalModel => {
  const m = load().find((x) => x.id === id);
  if (!m) throw new Error(t("unknown"));
  return m;
};

function settings(): LocalSettings {
  try {
    const s = JSON.parse(readFileSync(settingsFile(), "utf8")) as Partial<LocalSettings>;
    if (IDLE_MINUTES.includes(s.idleMinutes!)) return { idleMinutes: s.idleMinutes! };
  } catch {
    // not set yet
  }
  return { idleMinutes: 30 };
}

/** Headers already read, by path and size: the list is read on every change, a header only once. */
const headers = new Map<string, GgufInfo | null>();
function infoOf(m: Pick<LocalModel, "path" | "size" | "engine">): GgufInfo | null {
  const key = `${m.path}:${m.size}`;
  if (!headers.has(key)) headers.set(key, m.engine === "mlx" ? (mlxFolder(m.path)?.info ?? null) : readGguf(m.path));
  return headers.get(key)!;
}

/**
 * What a model weighs here, the context it gets and whether it drafts. Its own prediction layers need a GPU to be worth
 * running and room beside the model; without either it still drafts from what is already in the context.
 */
function plan(m: LocalModel, hw: Hardware): { weight: Weight; ctx: number; fast: boolean; draft: string | null; mtp: boolean } {
  const info = infoOf(m);
  if (m.engine === "mlx") {
    const weight = { size: m.size, info, bytesPerValue: MLX_BYTES };
    return { weight, ctx: contextFor(weight, hw), fast: false, draft: null, mtp: false };
  }
  const alone: Weight = { size: m.size, info };
  const fast = !m.slow;
  if (fast && hw.gpu && m.draft && existsSync(m.draft.path)) {
    const weight = { size: m.size + m.draft.size, info };
    if (fitOf(weight, hw).level === "fits") return { weight, ctx: contextFor(weight, hw), fast, draft: m.draft.path, mtp: false };
  }
  return { weight: alone, ctx: contextFor(alone, hw), fast, draft: null, mtp: !!info?.mtp && !!hw.gpu };
}

async function launch(id: string): Promise<Launch> {
  const m = find(id);
  const hw = await hardware();
  const p = plan(m, hw);
  const common = { need: needFor(p.weight, p.ctx), budget: memoryBudget(hw) };
  const env = commandEnv(process.env, path.dirname(m.path));
  if (m.engine === "mlx") {
    const python = mlxPython();
    if (!python) throw new Error(t("noMlx"));
    return { ...common, file: python, args: (port) => mlxArgs({ model: m.path, port, ctx: p.ctx }), env: { ...env, ...MLX_ENV }, alias: "default_model" };
  }
  const bin = llamaServer();
  if (!bin) throw new Error(t("noServer"));
  // An embedding model reads no more than it was trained for: past that its positions mean nothing.
  const embed = !!infoOf(m)?.embed;
  const ctx = embed ? Math.min(p.ctx, infoOf(m)?.trained ?? p.ctx) : p.ctx;
  return { ...common, file: bin, args: (port) => llamaArgs({ model: m.path, port, alias: m.id, ctx, fast: p.fast, mtp: p.mtp, draft: p.draft, embed }), env };
}

/** A check that hasn't finished in this long ends as failed: 850 tokens read and 128 written, on a slow computer. */
const SPEED_TIMEOUT = 180_000;

/** Runs the speed check on a loaded model through the gateway, the way a chat's request goes. */
async function measureSpeed(id: string): Promise<Speed> {
  const gateway = runner.gateway;
  if (!gateway) throw new Error(t("speedFailed", { error: "no gateway" }));
  let m: Measured = { sentAt: Date.now(), firstAt: null, endAt: 0, usage: null, timings: null };
  const res = await fetch(`${gateway.url}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${gateway.key}` },
    body: JSON.stringify(speedRequest(id, randomUUID())),
    signal: AbortSignal.timeout(SPEED_TIMEOUT),
  }).catch((e: unknown) => {
    throw new Error(t("speedFailed", { error: e instanceof Error ? e.message : String(e) }));
  });
  if (!res.ok || !res.body) throw new Error(t("speedFailed", { error: `HTTP ${res.status}` }));
  const decoder = new TextDecoder();
  let rest = "";
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(part, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("data:")) m = readChunk(m, line.slice(5).trim(), Date.now());
  }
  if (rest.startsWith("data:")) m = readChunk(m, rest.slice(5).trim(), Date.now());
  const speed = speedOf({ ...m, endAt: Date.now() });
  if (!speed) throw new Error(t("speedNothing"));
  return speed;
}

/** An embedding model, which answers `/v1/embeddings` only (gguf.ts `embed`); MLX's server runs none. */
const embeds = (m: LocalModel) => m.engine !== "mlx" && !!infoOf(m)?.embed;

/**
 * A model the chat picker offers without being asked: one that should run here, or that the user started by hand.
 * Never an embedding model, which can't chat.
 */
const offered = (m: LocalModel, hw: Hardware) => !embeds(m) && (m.tried === true || fitOf(plan(m, hw).weight, { ...hw, freeDisk: null }).level !== "too-big");

/** The last answer of `hardware()`, for the gateway's list of models, which doesn't wait for it. */
let known: Hardware | null = null;
const runner = new LocalRunner({
  launch,
  models: () => load().map((m) => ({ id: m.id, context: known ? plan(m, known).ctx : undefined })),
  engine: (id) => {
    const m = load().find((x) => x.id === id);
    return { engine: m?.engine ?? "llama", embed: !!m && embeds(m) };
  },
  idleMs: () => settings().idleMinutes * 60_000,
  changed: () => broadcast(),
  words: {
    busy: (ids) => t("memoryBusy", { names: load().filter((m) => ids.includes(m.id)).map((m) => m.name).join(", ") }),
    stopped: (log) => t("stopped", { log }),
    slow: () => t("slow"),
    unknown: () => t("unknown"),
    noResponses: () => t("noResponses"),
    embedOnly: () => t("embedOnly"),
    noEmbeddings: () => t("noEmbeddings"),
  },
});

// ---- The local API for other apps (local-api.ts) ----

const ta = translator("desktop.localApi", () => systemLocale(app.getPreferredSystemLanguages()));
const apiFile = () => path.join(app.getPath("userData"), "local-api.json");

/** Its settings, the key among them, encrypted with the system keychain; off when there is none to read them with. */
async function apiSettings(): Promise<ApiSettings> {
  try {
    const text = await readSealed(apiFile());
    return settingsFrom(text === null ? null : JSON.parse(text));
  } catch {
    return settingsFrom(null);
  }
}
async function saveApiSettings(s: ApiSettings): Promise<void> {
  if (!keychainAvailable()) throw new Error(ta("noKeychain"));
  await writeSealed(apiFile(), JSON.stringify(s));
}
const newApiKey = () => `ngtr-local-${randomBytes(32).toString("base64url")}`;

const api = new LocalApi({
  gateway: () => runner.gateway,
  models: () => load().map((m) => ({ id: m.id, name: m.name, context: known ? plan(m, known).ctx : undefined, endpoints: pathsFor({ engine: m.engine ?? "llama", embed: embeds(m) }) })),
  changed: () => send("local-api:changed"),
  words: {
    notAllowed: (reason) =>
      ({ host: ta("refused.host"), origin: ta("refused.origin"), key: ta("refused.key"), path: ta("refused.path"), method: ta("refused.method") })[reason] ?? ta("refused.key"),
    down: () => ta("down"),
  },
});

/** What Settings shows: the state, the address, the key (the page is the app's own window), the allowed pages. */
async function apiStatus() {
  const s = await apiSettings();
  return { state: api.status, on: s.on, port: s.port, key: s.key, origins: s.origins, url: `http://127.0.0.1:${s.port}/v1`, keychain: keychainAvailable() };
}

/**
 * This device's saved connections with the local models' pointed at this launch's gateway, whose address and key are
 * new each time: an automation can then use a local model before the window has opened.
 */
export function withGateway(providers: string | null): string | null {
  const gateway = runner.gateway;
  if (!providers || !gateway) return providers;
  const list = decodeDeviceConnections(providers);
  const ids = new Set(load().map((m) => localConnectionId(m.id)));
  return list.some((c) => ids.has(c.id)) ? encodeDeviceConnections(list.map((c) => (ids.has(c.id) ? { ...c, baseUrl: gateway.url, key: gateway.key } : c))) : providers;
}

/** A program on PATH (as winget, Scoop or a package manager installs it). */
function onPath(name: string): string | null {
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) {
    const p = d && path.join(d, name);
    if (p && path.isAbsolute(p) && existsSync(p)) return p;
  }
  return null;
}

/**
 * llama-server: the one bundled with the app (resources/llama, docs/product/local-models.md#the-bundled-llama-server; from
 * source, build/llama/<arch> after `npm run llama`), else the user's own (Homebrew, winget, a package).
 */
export function llamaServer(): string | null {
  const exe = process.platform === "win32" ? "llama-server.exe" : "llama-server";
  // From source this file runs as dist/main.js, so build/ is beside dist/.
  const bundled = app.isPackaged ? path.join(process.resourcesPath, "llama", exe) : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "build", "llama", process.arch, exe);
  const candidates = [bundled, "/opt/homebrew/bin/llama-server", "/usr/local/bin/llama-server", "/usr/bin/llama-server"];
  return candidates.find((c) => c && existsSync(c)) ?? onPath(exe);
}

// ---- This computer ----

let gpuProbe: Promise<Hardware["gpu"]> | null = null;

const run = (file: string, args: string[]) =>
  new Promise<string>((resolve) => execFile(file, args, { timeout: 4000, windowsHide: true }, (err, out) => resolve(err ? "" : String(out))));

/** The GPU llama.cpp would use, read once: Apple silicon, an NVIDIA card (nvidia-smi), or an AMD card's memory on Linux. */
function probeGpu(): Promise<Hardware["gpu"]> {
  gpuProbe ??= (async () => {
    const own = defaultGpu(process.platform, process.arch, os.totalmem());
    if (own) return own;
    const nvidia = parseNvidiaSmi(await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]));
    if (nvidia) return nvidia;
    if (process.platform === "linux") {
      try {
        let best = 0;
        for (const card of readdirSync("/sys/class/drm")) {
          const f = `/sys/class/drm/${card}/device/mem_info_vram_total`;
          if (/^card\d+$/.test(card) && existsSync(f)) best = Math.max(best, Number(readFileSync(f, "utf8").trim()) || 0);
        }
        if (best > 0) return { name: "AMD GPU", vram: best, unified: false };
      } catch {
        // no AMD card
      }
    }
    return null;
  })();
  return gpuProbe;
}

async function hardware(): Promise<Hardware> {
  let freeDisk: number | null = null;
  try {
    await mkdir(dir(), { recursive: true });
    const s = await statfs(dir());
    freeDisk = s.bavail * s.bsize;
  } catch {
    // unknown
  }
  known = { platform: process.platform, arch: process.arch, memory: os.totalmem(), cpus: os.cpus().length, gpu: await probeGpu(), freeDisk };
  return known;
}

async function status() {
  removeLeftovers();
  const hw = await hardware();
  const list = load();
  return {
    server: llamaServer(),
    hardware: hw,
    gateway: runner.gateway,
    models: list.map((m) => {
      const p = plan(m, hw);
      const state = runner.state(m.id);
      return {
        ...m,
        engine: m.engine ?? "llama",
        fit: fitOf(p.weight, { ...hw, freeDisk: null }),
        context: p.ctx,
        offered: offered(m, hw),
        embed: embeds(m),
        // How it drafts: with its own prediction layers, from the context only, or not at all (MLX).
        drafts: m.engine === "mlx" || embeds(m) ? null : p.draft || p.mtp ? "predicts" : "repeats",
        running: state && { ready: state === "ready" },
      };
    }),
    // Ollama's and LM Studio's, minus the ones already added.
    found: findModels({ home: os.homedir(), platform: process.platform, env: process.env })
      .filter((f) => !list.some((m) => m.path === f.path) && (f.engine !== "mlx" || mlxAvailable()))
      .map((f) => ({ id: f.id, name: f.name, size: f.size, app: f.app, engine: f.engine, fit: fitOf({ size: f.size }, { ...hw, freeDisk: null }) })),
    mlx: { available: mlxAvailable(), installed: !!mlxPython(), outdated: mlxAvailable() && mlxOutdated() },
    settings: settings(),
    // Curated models, minus the ones already downloaded.
    suggestions: suggestions(hw).filter((s) => !list.some((m) => m.repo === s.repo)),
    download,
  };
}

// ---- Hugging Face ----

async function hfJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
  } catch {
    throw offline();
  }
  if (!res.ok) throw httpError(res.status);
  return res.json();
}

async function search(query: string, engine: Engine) {
  const hw = await hardware();
  const results = parseSearch(await hfJson(searchUrl(query, engine, HF_ORIGIN)));
  return results.map((r) => {
    const size = r.params ? estimateSize(r.params) : null;
    return { ...r, engine, size, fit: size ? fitOf({ size }, hw) : null };
  });
}

/** A repository's files for an engine: GGUF quantizations with the draft model beside them, or an MLX model as a whole. */
async function quantsOf(repo: string, engine: Engine): Promise<{ quants: Quant[]; draft: { path: string; size: number } | null; gated: boolean }> {
  const [tree, info] = await Promise.all([
    hfJson(`${HF_ORIGIN}/api/models/${repo}/tree/main?recursive=true`),
    hfJson(`${HF_ORIGIN}/api/models/${repo}?expand[]=gated`).catch(() => null),
  ]);
  const gated = !!info && typeof info === "object" && [true, "auto", "manual"].includes((info as { gated?: unknown }).gated as never);
  if (engine === "mlx") {
    const files = mlxFiles(tree);
    const quant = /(\d+(?:\.\d+)?-?bit|bf16|fp16|MXFP4[\w-]*)/i.exec(repo.split("/")[1])?.[1] ?? "MLX";
    return { quants: files.length ? [{ quant, files, size: files.reduce((n, f) => n + f.size, 0) }] : [], draft: null, gated };
  }
  const files = parseTree(tree);
  return { quants: groupQuants(files), draft: draftFile(files), gated };
}

async function files(repo: string, engine: Engine) {
  const hw = await hardware();
  const { quants, gated } = await quantsOf(repo, engine);
  const pick = pickQuant(quants, hw);
  return {
    repo,
    engine,
    gated,
    pick: pick ? pick.files[0].path : null,
    quants: quants.map((q) => ({ quant: q.quant, file: q.files[0].path, parts: engine === "mlx" ? 1 : q.files.length, size: q.size, fit: fitOf(q, hw) })),
  };
}

/** Downloads files into the models folder (an MLX model's into a folder of its own there), one after another. */
async function fetchFiles(id: number, parts: { url: string; name: string; size: number }[], signal: AbortSignal): Promise<void> {
  let done = 0;
  for (const p of parts) {
    const dest = path.join(dir(), p.name);
    if (!dest.startsWith(dir() + path.sep)) throw new Error(t("badLink"));
    await mkdir(path.dirname(dest), { recursive: true });
    if (existsSync(dest)) {
      done += statSync(dest).size;
      continue;
    }
    const part = `${dest}.part`;
    try {
      // A download that stops sending for a minute ends as failed instead of hanging.
      const stall = new AbortController();
      let timer = setTimeout(() => stall.abort(), 60_000);
      const res = await fetch(p.url, { signal: AbortSignal.any([signal, stall.signal]), redirect: "follow" });
      if (!res.ok || !res.body) throw httpError(res.status);
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
      let last = 0;
      body.on("data", (c: Buffer) => {
        done += c.length;
        clearTimeout(timer);
        timer = setTimeout(() => stall.abort(), 60_000);
        if (Date.now() - last > 400) {
          last = Date.now();
          dispatch({ type: "progress", id, done });
        }
      });
      try {
        await pipeline(body, createWriteStream(part));
      } finally {
        clearTimeout(timer);
      }
      await rename(part, dest);
    } catch (err) {
      await rm(part, { force: true });
      if (signal.aborted) throw err;
      if (err instanceof Error && err.name === "AbortError") throw stalled();
      throw err instanceof TypeError ? offline() : err;
    }
  }
}

/**
 * One download, from a repository (the quantization `pickQuant` chooses, or the one asked for) or a pasted link.
 * Returns the new model's id, or null when it was cancelled or failed (the download state says which). Throws only
 * before it starts (a bad link, another download running). A model too big for this computer's memory is asked about
 * first in a native dialog (`askTooBig`), whichever button or link started it; the answer No cancels it.
 */
async function startDownload(a: Record<string, unknown>, win: BrowserWindow | null): Promise<string | null> {
  const id = nextDownload++;
  const repo = a.repo;
  const engine: Engine = a.engine === "mlx" ? "mlx" : "llama";
  const url = typeof a.url === "string" ? a.url.trim() : "";
  if (!repoIdOk(repo) && !modelDownloadAllowed(url, HF_ORIGIN)) throw new Error(t("badLink"));
  if (engine === "mlx" && (!repoIdOk(repo) || !mlxAvailable())) throw new Error(t("noMlx"));
  if (!repoIdOk(repo) && notAModel(new URL(url).pathname)) throw new Error(t("notAModel"));
  const label = repoIdOk(repo) ? repo.split("/")[1].replace(/-GGUF$/i, "") : decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "model.gguf");
  // Claim the one download slot before the first await.
  dispatch({ type: "start", id, label });
  if (download.status !== "preparing" || download.id !== id) throw new Error(t("busy"));
  const ctl = new AbortController();
  downloadAbort = ctl;
  try {
    let parts: { url: string; name: string; size: number }[];
    let quant: string | null = null;
    let draft: LocalModel["draft"];
    // The first MLX model brings the engine; the page said so before the click.
    if (engine === "mlx" && !mlxPython()) await installMlx(ctl.signal).catch((e) => Promise.reject(ctl.signal.aborted ? e : new Error(t("mlxFailed", { error: e instanceof Error ? e.message : String(e) }))));
    if (repoIdOk(repo)) {
      const { quants, draft: predictor } = await quantsOf(repo, engine);
      const hw = await hardware();
      const q = typeof a.file === "string" ? quants.find((x) => x.files[0].path === a.file) : pickQuant(quants, hw);
      if (!q) throw new Error(quants.length ? t("fileGone") : t("noFiles"));
      quant = q.quant;
      const into = engine === "mlx" ? `${mlxFolderName(repo)}${path.sep}` : "";
      parts = q.files.map((f) => ({ url: resolveUrl(repo, f.path, HF_ORIGIN), name: into + path.basename(f.path), size: f.size }));
      // Its prediction layers come along when there is a GPU to run them on and room for them.
      if (predictor && hw.gpu && fitOf({ size: q.size + predictor.size }, hw).level === "fits") {
        parts.push({ url: resolveUrl(repo, predictor.path, HF_ORIGIN), name: path.basename(predictor.path), size: predictor.size });
        draft = { path: path.join(dir(), path.basename(predictor.path)), size: predictor.size };
      }
      const bytes = parts.reduce((n, p) => n + p.size, 0);
      if (hw.freeDisk !== null && hw.freeDisk < bytes + 1e9) throw new Error(t("noDisk", { need: Math.ceil(bytes / 1e9), free: Math.floor(hw.freeDisk / 1e9) }));
    } else {
      const head = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (head && !head.ok) throw httpError(head.status);
      parts = [{ url, name: label, size: Number(head?.headers.get("content-length") ?? 0) }];
    }
    const weights = parts.reduce((n, p) => n + p.size, 0) - (draft?.size ?? 0);
    if (weights > 0 && fitOf({ size: weights }, await hardware()).level === "too-big" && !(await askTooBig(win, quant ? `${label} ${quant}` : label, weights))) {
      ctl.abort();
      dispatch({ type: "cancel" });
      return null;
    }
    const first = path.join(dir(), parts[0].name);
    const file = engine === "mlx" ? path.dirname(first) : first;
    if (load().some((m) => m.path === file)) throw new Error(t("exists", { name: label }));
    const total = parts.reduce((n, p) => n + p.size, 0);
    dispatch({ type: "resolved", id, label, quant, total });
    await fetchFiles(id, parts, ctl.signal);
    const list = load();
    const modelId = modelIdFromName(path.basename(file).replace(/\.mlx$/, "").replace(/^.*?--/, ""), list.map((m) => m.id));
    list.push({
      id: modelId,
      name: engine === "mlx" ? `${label} (MLX)` : path.basename(file, ".gguf").replace(/-0*1-of-\d+$/i, ""),
      path: file,
      size: total ? total - (draft?.size ?? 0) : statSync(file).size,
      managed: true,
      ...(engine === "mlx" ? { engine } : {}),
      ...(repoIdOk(repo) ? { repo, quant: quant ?? undefined } : {}),
      ...(draft ? { draft } : {}),
    });
    save(list);
    dispatch({ type: "finished", id });
    return modelId;
  } catch (err) {
    // Cancelled: the machine is idle already, and the page shows nothing.
    if (ctl.signal.aborted) return null;
    // The page shows the failure from the state, so the call itself ends without an error.
    dispatch({ type: "failed", id, error: err instanceof Error ? err.message : String(err) });
    return null;
  } finally {
    if (downloadAbort === ctl) downloadAbort = null;
    broadcast();
  }
}

/**
 * Whether to download a model that is too big for this computer's memory (`fitOf` says "too-big": it would fail to
 * load or stall the computer). Asked in the main process so every way to start a download gets the same question.
 */
async function askTooBig(win: BrowserWindow | null, name: string, size: number): Promise<boolean> {
  const hw = await hardware();
  const fit = fitOf({ size }, hw);
  const values = { name, device: process.platform === "darwin" ? "mac" : "other", need: Math.ceil(fit.need / 1e9), memory: Math.round(fit.memory / 1024 ** 3), size: Math.ceil(size / 1e9) };
  const opts = {
    type: "warning" as const,
    message: t("tooBig", values),
    detail: t("tooBigDetail", values),
    buttons: [t("downloadAnyway"), t("cancel")],
    defaultId: 1,
    cancelId: 1,
  };
  const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return response === 0;
}

/**
 * Removes image add-ons (vision projectors) and imatrix files an older build saved in the models folder as if they were
 * models (they can never load; `load` already hides them), each time the page asks for the status. A draft model
 * listed beside a model is kept.
 */
function removeLeftovers(): void {
  let names: string[];
  try {
    names = readdirSync(dir());
  } catch {
    return;
  }
  const list = load();
  const used = new Set(list.flatMap((m) => [m.path, m.draft?.path]));
  for (const name of names) {
    const file = path.join(dir(), name);
    if (/\.gguf$/i.test(name) && /mmproj|imatrix/i.test(name) && !used.has(file)) rmSync(file, { force: true });
  }
}

export function stopLocalModels(): void {
  void api.close();
  runner.close();
  downloadAbort?.abort();
}

/** Answers the page's calls, and opens the gateway the local models' connections point at. */
export async function installLocalModels(): Promise<void> {
  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, a: Record<string, unknown>) => Promise<unknown>) =>
    ipcMain.handle(channel, async (e, arg: unknown) => {
      if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Not allowed.");
      try {
        return { ok: true, value: await fn(e, (arg && typeof arg === "object" ? arg : {}) as Record<string, unknown>) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

  handle("local-models:status", async () => status());

  handle("local-models:search", async (_e, a) => {
    const q = typeof a.query === "string" ? a.query.trim() : "";
    if (!q || q.length > 100) throw new Error(t("emptySearch"));
    return search(q, a.engine === "mlx" && mlxAvailable() ? "mlx" : "llama");
  });

  handle("local-models:files", async (_e, a) => {
    if (!repoIdOk(a.repo)) throw new Error(t("unknown"));
    return files(a.repo, a.engine === "mlx" ? "mlx" : "llama");
  });

  handle("local-models:add-file", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = { title: t("addTitle"), buttonLabel: t("addButton"), properties: ["openFile"] as "openFile"[], filters: [{ name: t("addFilter"), extensions: ["gguf"] }] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return status();
    if (notAModel(file)) throw new Error(t("notAModel"));
    const list = load();
    if (!list.some((m) => m.path === file)) {
      list.push({ id: modelIdFromName(path.basename(file), list.map((m) => m.id)), name: path.basename(file, ".gguf"), path: file, size: statSync(file).size, managed: false });
      save(list);
    }
    return status();
  });

  handle("local-models:download", async (e, a) => {
    const id = await startDownload(a, BrowserWindow.fromWebContents(e.sender));
    return { id, status: await status() };
  });

  handle("local-models:cancel-downloads", async () => {
    if (busy(download)) {
      downloadAbort?.abort();
      dispatch({ type: "cancel" });
    }
    return true;
  });

  handle("local-models:dismiss", async () => {
    dispatch({ type: "dismiss" });
    return true;
  });

  handle("local-models:use-found", async (_e, a) => {
    const f = findModels({ home: os.homedir(), platform: process.platform, env: process.env }).find((x) => x.id === a.id);
    if (!f) throw new Error(t("unknown"));
    const list = load();
    const had = list.find((m) => m.path === f.path);
    if (had) return { id: had.id, status: await status() };
    if (f.engine === "llama" && !readGguf(f.path)) throw new Error(t("unreadable", { name: f.name }));
    const id = modelIdFromName(f.name.replaceAll(/[:/]/g, "-"), list.map((m) => m.id));
    save([...list, { id, name: f.name, path: f.path, size: f.size, managed: false, app: f.app, ...(f.engine === "mlx" ? { engine: f.engine } : {}) }]);
    broadcast();
    return { id, status: await status() };
  });

  // The download slot is also the engine's, so an install shows, cancels and fails like a model's download.
  handle("local-models:install-mlx", async () => {
    if (!mlxAvailable()) throw new Error(t("noMlx"));
    const id = nextDownload++;
    dispatch({ type: "start", id, label: "MLX" });
    if (download.status !== "preparing" || download.id !== id) throw new Error(t("busy"));
    const ctl = new AbortController();
    downloadAbort = ctl;
    try {
      await installMlx(ctl.signal);
      dispatch({ type: "finished", id });
    } catch (e) {
      if (!ctl.signal.aborted) dispatch({ type: "failed", id, error: t("mlxFailed", { error: e instanceof Error ? e.message : String(e) }) });
    } finally {
      if (downloadAbort === ctl) downloadAbort = null;
      broadcast();
    }
    return status();
  });

  handle("local-models:remove-mlx", async () => {
    if (busy(download)) throw new Error(t("busy"));
    await Promise.all(load().filter((m) => m.engine === "mlx").map((m) => runner.stop(m.id)));
    await removeMlx();
    broadcast();
    return status();
  });

  handle("local-models:settings", async (_e, a) => {
    if (!IDLE_MINUTES.includes(a.idleMinutes as number)) throw new Error("Invalid setting.");
    writeFileSync(settingsFile(), JSON.stringify({ idleMinutes: a.idleMinutes }));
    broadcast();
    return status();
  });

  handle("local-models:set-fast", async (_e, a) => {
    const m = find(a.id);
    // The last speed check measured the other way of writing.
    save(load().map((x) => (x.id === m.id ? { ...x, slow: a.on === false, speed: undefined } : x)));
    // It applies the next time the model loads: at once when it isn't answering anything.
    await runner.stopIfQuiet(m.id);
    broadcast();
    return status();
  });

  handle("local-models:start", async (_e, a) => {
    const m = find(a.id);
    await runner.load(m.id);
    if (!m.tried) save(load().map((x) => (x.id === m.id ? { ...x, tried: true } : x)));
    broadcast();
    return status();
  });

  handle("local-models:speed", async (_e, a) => {
    const m = find(a.id);
    // Loading first, so the time it takes to read the weights isn't counted as reading the prompt.
    await runner.load(m.id);
    const speed = await measureSpeed(m.id);
    save(load().map((x) => (x.id === m.id ? { ...x, tried: true, speed: { ...speed, at: new Date().toISOString() } } : x)));
    broadcast();
    return status();
  });

  handle("local-models:stop", async (_e, a) => {
    await runner.stop(String(a.id));
    return status();
  });

  handle("local-models:remove", async (_e, a) => {
    const list = load();
    const m = list.find((x) => x.id === a.id);
    if (!m) return status();
    await runner.stop(m.id);
    if (m.managed && m.path.startsWith(dir() + path.sep)) {
      // A split model's other parts sit beside the first one.
      const split = /^(.*)-0*1-of-(\d+)\.gguf$/i.exec(path.basename(m.path));
      const parts = split ? Array.from({ length: Number(split[2]) }, (_, i) => path.join(dir(), `${split[1]}-${String(i + 1).padStart(5, "0")}-of-${split[2]}.gguf`)) : [m.path];
      for (const p of m.engine === "mlx" ? [m.path] : parts) await rm(p, { recursive: m.engine === "mlx", force: true });
      // The draft model goes too, unless another size of the same model uses it.
      if (m.draft?.path.startsWith(dir() + path.sep) && !list.some((x) => x.id !== m.id && x.draft?.path === m.draft!.path)) await rm(m.draft.path, { force: true });
    }
    save(list.filter((x) => x.id !== m.id));
    broadcast();
    return status();
  });

  handle("local-api:status", async () => apiStatus());

  handle("local-api:set", async (_e, a) => {
    const current = await apiSettings();
    const next = changeFrom(a, current);
    if ("error" in next) throw new Error(next.error === "port" ? ta("badPort") : ta("badOrigin", { value: next.value ?? "" }));
    // The key is made the first time it is turned on, and kept after.
    const s = next.on && !next.key ? { ...next, key: newApiKey() } : next;
    await saveApiSettings(s);
    await api.apply(s);
    return apiStatus();
  });

  handle("local-api:new-key", async () => {
    const s = { ...(await apiSettings()), key: newApiKey() };
    await saveApiSettings(s);
    await api.apply(s);
    return apiStatus();
  });

  void hardware();
  await runner.listen();
  await api.apply(await apiSettings());
}
