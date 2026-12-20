/**
 * Local models without the window (docs/product/local-models.md): the list of models, what this computer can run, Hugging
 * Face's search and downloads, and the gateway that loads a model when a request names it (local-runner.ts). The desktop
 * app (local-models.ts, with its IPC, native dialogs, keychain and MLX engine around it) and `ngtr models serve`
 * (cli/local-models.ts, docs/product/local-models.md#running-on-a-server) both run this one implementation, so the rules
 * that decide what fits, which file is downloaded and the context a model gets can't drift apart. Nothing here imports
 * Electron.
 *
 * Models come from the user's own disk (picked, or found in Ollama's and LM Studio's folders; used in place) or are
 * downloaded from Hugging Face into `<data>/models` on the user's request. Callers name repositories, quantization names
 * and model ids, never paths or file addresses they made up; the rules are in local-rules.ts.
 */

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { Locale } from "@/messages";

import { commandEnv } from "./code/rules.js";
import { readGguf, type GgufInfo } from "./gguf.js";
import { translator } from "./i18n.js";
import { IDLE, busy, transition, type DownloadEvent, type DownloadState } from "./local-download-machine.js";
import { findModels, type FoundModel } from "./local-found.js";
import { MLX_BYTES, MLX_ENV, mlxArgs, mlxFiles, mlxFolder, mlxFolderName } from "./local-mlx-rules.js";
import { BUNDLED_CATALOG, betterPick, type Catalog } from "@/lib/models/local-catalog";

import {
  CONTEXT_CHOICES,
  chosenContext,
  defaultGpu,
  draftFile,
  estimateSize,
  fitOf,
  groupQuants,
  hfOrigin,
  httpProblem,
  llamaArgs,
  memoryBudget,
  modelDownloadAllowed,
  modelIdFromName,
  needFor,
  notAModel,
  parseNvidiaSmi,
  parseSearch,
  parseTree,
  pickQuant,
  repoIdOk,
  resolveUrl,
  searchUrl,
  suggestions,
  type Engine,
  type Fit,
  type Hardware,
  type Quant,
  type Weight,
} from "./local-rules.js";
import { type Engines } from "./local-engines.js";
import { engineNameOk } from "./local-engines-rules.js";
import { LocalRunner, pathsFor, type Launch } from "./local-runner.js";
import { readChunk, speedOf, speedRequest, type Measured, type Speed } from "./local-speed.js";

export interface LocalModel {
  id: string;
  name: string;
  /** A GGUF file, or an MLX model's folder. */
  path: string;
  size: number;
  /** Downloaded into the models folder (removing it deletes the file); else the user's own file. */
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
  /**
   * The last speed check here (local-speed.ts), with when it ran and on which engine (a GPU engine's name, or "bundled");
   * dropped when a setting that changes it does.
   */
  speed?: Speed & { at: string; engine?: string };
  /** The last check on each engine, so a faster engine's difference shows (docs/product/local-models.md#faster-gpu-engines). */
  speeds?: Record<string, Speed & { at: string }>;
}

/** Settings for every local model, in `<data>/local-settings.json`. */
export interface LocalSettings {
  /** Unload a model nobody asked for this many minutes; 0 keeps it loaded. */
  idleMinutes: number;
  /** The context every model runs with, tokens (`CONTEXT_CHOICES`); 0 picks the largest that fits, per model. */
  context: number;
  /** Where downloads and imports go: a folder the user picked in the native dialog, or null for `<data>/models`. */
  folder: string | null;
  /**
   * Every models folder the app has written into, the default one aside. A downloaded model stays where it was saved when
   * the folder changes, and the app deletes a model's files only inside one of its own folders.
   */
  folders: string[];
}
/** The choices Settings offers. */
export const IDLE_MINUTES = [5, 15, 30, 60, 0];

/** The MLX engine (local-mlx.ts), which only the desktop app on Apple silicon has. */
export interface MlxEngine {
  available: () => boolean;
  python: () => string | null;
  outdated: () => boolean;
  install: (signal: AbortSignal) => Promise<void>;
  remove: () => Promise<void>;
}

export interface CoreOptions {
  /**
   * Holds `models/` (unless another models folder is set), `local-models.json` and `local-settings.json`: the app's
   * userData, or the server's data folder.
   */
  dataDir: () => string;
  locale: Locale | (() => Locale);
  /** llama-server to run GGUF models with, or null when there is none. */
  llamaServer: () => string | null;
  /** The optional GPU engines (local-engines.ts); when one is in use it runs GGUF models instead. */
  engines: Engines | null;
  mlx: MlxEngine | null;
  /** The list or a model's state changed. */
  changed: () => void;
  /** The download's state changed. */
  progress: (d: DownloadState) => void;
  /** Whether to download a model too big for this computer's memory (`fit` says "too-big"). */
  askTooBig: (q: { name: string; size: number; fit: Fit }) => Promise<boolean>;
  /** Overrides the saved idle setting (the server's `--idle-minutes`). */
  idleMinutes?: number;
  /** The recommended models (web/src/lib/models/local-catalog.ts): a newer list the app fetched, else the bundled one. */
  catalog?: () => Catalog;
  /** Whether a model is loading or answering, or a download is running: the app keeps the computer awake for it. */
  working?: (on: boolean) => void;
}

/** Where every Hugging Face URL points: the validated HF_ENDPOINT mirror when set, otherwise huggingface.co. Read once. */
const HF_ORIGIN = hfOrigin(process.env.HF_ENDPOINT) ?? "https://huggingface.co";

/** A check that hasn't finished in this long ends as failed: 850 tokens read and 128 written, on a slow computer. */
const SPEED_TIMEOUT = 180_000;

/** A program on PATH (as winget, Scoop or a package manager installs it). */
function onPath(name: string): string | null {
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) {
    const p = d && path.join(d, name);
    if (p && path.isAbsolute(p) && existsSync(p)) return p;
  }
  return null;
}

/** llama-server: the one given (bundled with the app, or named by the server's settings), else the user's own. */
export function findLlamaServer(given: string | null): string | null {
  const exe = process.platform === "win32" ? "llama-server.exe" : "llama-server";
  const candidates = [given, "/opt/homebrew/bin/llama-server", "/usr/local/bin/llama-server", "/usr/bin/llama-server"];
  return candidates.find((c): c is string => !!c && existsSync(c)) ?? onPath(exe);
}

const run = (file: string, args: string[]) =>
  new Promise<string>((resolve) => execFile(file, args, { timeout: 4000, windowsHide: true }, (err, out) => resolve(err ? "" : String(out))));

let gpuProbe: Promise<Hardware["gpu"]> | null = null;

/** The GPU llama.cpp would use, read once: Apple silicon, an NVIDIA card (nvidia-smi), or an AMD card's memory on Linux. */
export function probeGpu(): Promise<Hardware["gpu"]> {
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

export type LocalCore = ReturnType<typeof createLocalCore>;

export function createLocalCore(o: CoreOptions) {
  const t = translator("desktop.localModels", o.locale);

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

  const defaultDir = () => path.join(o.dataDir(), "models");
  const dir = () => settings().folder ?? defaultDir();
  /** The folders whose model files are the app's to delete: the default one, the one in use and any used before. */
  const ownDirs = () => [defaultDir(), ...settings().folders].map((d) => path.resolve(d));
  const inOwnDir = (file: string) => ownDirs().includes(path.resolve(path.dirname(file)));
  const listFile = () => path.join(o.dataDir(), "local-models.json");
  const settingsFile = () => path.join(o.dataDir(), "local-settings.json");
  const mlxOn = () => !!o.mlx?.available();

  let download: DownloadState = IDLE;
  let downloadAbort: AbortController | null = null;
  let nextDownload = 1;

  // Whether anything here is working (a model loading or answering, a download), for the app to keep the computer awake.
  let modelsWorking = false;
  const reportWorking = () => o.working?.(modelsWorking || busy(download));

  function dispatch(e: DownloadEvent): DownloadState {
    const next = transition(download, e);
    if (next !== download) {
      const was = busy(download);
      download = next;
      o.progress(download);
      if (busy(next) !== was) reportWorking();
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
    const out: LocalSettings = { idleMinutes: 30, context: 0, folder: null, folders: [] };
    try {
      const s = JSON.parse(readFileSync(settingsFile(), "utf8")) as Partial<LocalSettings>;
      if (IDLE_MINUTES.includes(s.idleMinutes!)) out.idleMinutes = s.idleMinutes!;
      if (CONTEXT_CHOICES.includes(s.context!)) out.context = s.context!;
      if (typeof s.folder === "string" && path.isAbsolute(s.folder)) out.folder = s.folder;
      if (Array.isArray(s.folders)) out.folders = s.folders.filter((f): f is string => typeof f === "string" && path.isAbsolute(f));
    } catch {
      // not set yet
    }
    return out;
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
      return { weight, ctx: chosenContext(weight, hw, settings().context), fast: false, draft: null, mtp: false };
    }
    const alone: Weight = { size: m.size, info };
    const fast = !m.slow;
    if (fast && hw.gpu && m.draft && existsSync(m.draft.path)) {
      const weight = { size: m.size + m.draft.size, info };
      if (fitOf(weight, hw).level === "fits") return { weight, ctx: chosenContext(weight, hw, settings().context), fast, draft: m.draft.path, mtp: false };
    }
    return { weight: alone, ctx: chosenContext(alone, hw, settings().context), fast, draft: null, mtp: !!info?.mtp && !!hw.gpu };
  }

  async function launch(id: string): Promise<Launch> {
    const m = find(id);
    const hw = await hardware();
    const p = plan(m, hw);
    const common = { need: needFor(p.weight, p.ctx), budget: memoryBudget(hw) };
    const env = commandEnv(process.env, path.dirname(m.path));
    if (m.engine === "mlx") {
      const python = o.mlx?.python();
      if (!python) throw new Error(t("noMlx"));
      return { ...common, file: python, args: (port) => mlxArgs({ model: m.path, port, ctx: p.ctx }), env: { ...env, ...MLX_ENV }, alias: "default_model" };
    }
    // A GPU engine when one is in use; if it stops while loading, the bundled one from then on.
    const gpu = o.engines?.current() ?? null;
    const bin = gpu?.file ?? o.llamaServer();
    if (!bin) throw new Error(t("noServer"));
    const onCrash = gpu
      ? (log: string) => {
          o.engines!.failed(gpu.name, log);
          o.changed();
        }
      : undefined;
    // An embedding model reads no more than it was trained for: past that its positions mean nothing.
    const embed = !!infoOf(m)?.embed;
    const ctx = embed ? Math.min(p.ctx, infoOf(m)?.trained ?? p.ctx) : p.ctx;
    return { ...common, file: bin, args: (port) => llamaArgs({ model: m.path, port, alias: m.id, ctx, fast: p.fast, mtp: p.mtp, draft: p.draft, embed }), env, onCrash };
  }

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
    idleMs: () => (o.idleMinutes ?? settings().idleMinutes) * 60_000,
    changed: () => o.changed(),
    working: (on) => {
      modelsWorking = on;
      reportWorking();
    },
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

  /** The models other programs may name, as the local API lists them, with the paths each answers. */
  const apiModels = () =>
    load().map((m) => ({ id: m.id, name: m.name, context: known ? plan(m, known).ctx : undefined, endpoints: pathsFor({ engine: m.engine ?? "llama", embed: embeds(m) }) }));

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
    const catalog = o.catalog?.() ?? BUNDLED_CATALOG;
    const recommended = suggestions(hw, catalog).filter((s) => !list.some((m) => m.repo === s.repo));
    return {
      server: o.llamaServer(),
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
        .filter((f) => !list.some((m) => m.path === f.path) && (f.engine !== "mlx" || mlxOn()))
        .map((f) => ({ id: f.id, name: f.name, size: f.size, app: f.app, engine: f.engine, fit: fitOf({ size: f.size }, { ...hw, freeDisk: null }) })),
      mlx: { available: mlxOn(), installed: !!o.mlx?.python(), outdated: mlxOn() && !!o.mlx?.outdated() },
      engines: o.engines ? await o.engines.status() : null,
      settings: { idleMinutes: settings().idleMinutes, context: settings().context },
      folder: { path: dir(), custom: settings().folder !== null },
      // Recommended models, minus the ones already downloaded, and the one that would beat every model here, if any.
      suggestions: recommended,
      better: betterPick(list.map((m) => m.repo), catalog, recommended),
      catalogUpdated: catalog.updated,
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
    if (!query || query.length > 100) throw new Error(t("emptySearch"));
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
    if (!repoIdOk(repo)) throw new Error(t("unknown"));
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
   * first (`askTooBig`), whichever way the download started; the answer No cancels it.
   */
  async function startDownload(a: Record<string, unknown>): Promise<string | null> {
    const id = nextDownload++;
    const repo = a.repo;
    const engine: Engine = a.engine === "mlx" ? "mlx" : "llama";
    const url = typeof a.url === "string" ? a.url.trim() : "";
    if (!repoIdOk(repo) && !modelDownloadAllowed(url, HF_ORIGIN)) throw new Error(t("badLink"));
    if (engine === "mlx" && (!repoIdOk(repo) || !mlxOn())) throw new Error(t("noMlx"));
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
      if (engine === "mlx" && !o.mlx?.python())
        await o.mlx!.install(ctl.signal).catch((e) => Promise.reject(ctl.signal.aborted ? e : new Error(t("mlxFailed", { error: e instanceof Error ? e.message : String(e) }))));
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
      if (weights > 0) {
        const fit = fitOf({ size: weights }, await hardware());
        if (fit.level === "too-big" && !(await o.askTooBig({ name: quant ? `${label} ${quant}` : label, size: weights, fit }))) {
          ctl.abort();
          dispatch({ type: "cancel" });
          return null;
        }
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
      o.changed();
    }
  }

  function cancelDownload(): void {
    if (!busy(download)) return;
    downloadAbort?.abort();
    dispatch({ type: "cancel" });
  }

  /**
   * Removes image add-ons (vision projectors) and imatrix files an older build saved in the models folder as if they were
   * models (they can never load; `load` already hides them), each time the status is read. A draft model listed beside
   * a model is kept. Only the default folder: older builds wrote nowhere else, and a folder the user picked may hold
   * their own files.
   */
  function removeLeftovers(): void {
    let names: string[];
    try {
      names = readdirSync(defaultDir());
    } catch {
      return;
    }
    const list = load();
    const used = new Set(list.flatMap((m) => [m.path, m.draft?.path]));
    for (const name of names) {
      const file = path.join(defaultDir(), name);
      if (/\.gguf$/i.test(name) && /mmproj|imatrix/i.test(name) && !used.has(file)) rmSync(file, { force: true });
    }
  }

  /**
   * Adds a GGUF file: the user's own, used where it is, or one an import made in the models folder (`from` says where
   * it came from), which is the app's to delete like a download.
   */
  function addFile(file: string, from?: { repo?: string; quant?: string }): string {
    if (notAModel(file)) throw new Error(t("notAModel"));
    const list = load();
    const had = list.find((m) => m.path === file);
    if (had) return had.id;
    const id = modelIdFromName(path.basename(file), list.map((m) => m.id));
    // Only a file an import made is the app's to delete; the user's own stays even in a models folder they picked.
    const managed = !!from && inOwnDir(file);
    save([...list, { id, name: path.basename(file, ".gguf"), path: file, size: statSync(file).size, managed, ...(from?.repo ? { repo: from.repo } : {}), ...(from?.quant ? { quant: from.quant } : {}) }]);
    o.changed();
    return id;
  }

  /** Adds one of Ollama's or LM Studio's models, used in place. */
  function useFound(foundId: unknown): string {
    const f = findModels({ home: os.homedir(), platform: process.platform, env: process.env }).find((x) => x.id === foundId);
    if (!f) throw new Error(t("unknown"));
    const list = load();
    const had = list.find((m) => m.path === f.path);
    if (had) return had.id;
    if (f.engine === "llama" && !readGguf(f.path)) throw new Error(t("unreadable", { name: f.name }));
    const id = modelIdFromName(f.name.replaceAll(/[:/]/g, "-"), list.map((m) => m.id));
    save([...list, { id, name: f.name, path: f.path, size: f.size, managed: false, app: f.app, ...(f.engine === "mlx" ? { engine: f.engine } : {}) }]);
    o.changed();
    return id;
  }

  /** The download slot is also the engine's, so an install shows, cancels and fails like a model's download. */
  async function installMlx(): Promise<void> {
    if (!o.mlx || !mlxOn()) throw new Error(t("noMlx"));
    const id = nextDownload++;
    dispatch({ type: "start", id, label: "MLX" });
    if (download.status !== "preparing" || download.id !== id) throw new Error(t("busy"));
    const ctl = new AbortController();
    downloadAbort = ctl;
    try {
      await o.mlx.install(ctl.signal);
      dispatch({ type: "finished", id });
    } catch (e) {
      if (!ctl.signal.aborted) dispatch({ type: "failed", id, error: t("mlxFailed", { error: e instanceof Error ? e.message : String(e) }) });
    } finally {
      if (downloadAbort === ctl) downloadAbort = null;
      o.changed();
    }
  }

  async function removeMlx(): Promise<void> {
    if (busy(download)) throw new Error(t("busy"));
    await Promise.all(load().filter((m) => m.engine === "mlx").map((m) => runner.stop(m.id)));
    await o.mlx?.remove();
    o.changed();
  }

  /** Saves the settings Settings sends; a changed context applies to each model the next time it loads (at once when it is quiet). */
  async function setSettings(a: { idleMinutes?: unknown; context?: unknown }): Promise<void> {
    const next = settings();
    if (a.idleMinutes !== undefined) {
      if (!IDLE_MINUTES.includes(a.idleMinutes as number)) throw new Error("Invalid setting.");
      next.idleMinutes = a.idleMinutes as number;
    }
    const contextChanged = a.context !== undefined && a.context !== next.context;
    if (a.context !== undefined) {
      if (!CONTEXT_CHOICES.includes(a.context as number)) throw new Error("Invalid setting.");
      next.context = a.context as number;
    }
    writeFileSync(settingsFile(), JSON.stringify(next));
    if (contextChanged) await Promise.all(load().map((m) => runner.stopIfQuiet(m.id)));
    o.changed();
  }

  /**
   * Sets where downloads and imports go: a folder picked in the native dialog, or null for the default one. Models already
   * downloaded stay where they are and keep working. Refused while a download runs, and for a folder the app can't write in.
   */
  async function setFolder(folder: string | null): Promise<void> {
    if (busy(download)) throw new Error(t("busy"));
    const next = settings();
    if (folder !== null && !path.isAbsolute(folder)) throw new Error("Invalid folder.");
    const chosen = folder === null || path.resolve(folder) === path.resolve(defaultDir()) ? null : path.resolve(folder);
    if (chosen !== null) {
      const probe = path.join(chosen, `.neuralgtr-write-check-${process.pid}`);
      try {
        await mkdir(chosen, { recursive: true });
        writeFileSync(probe, "");
        rmSync(probe, { force: true });
      } catch {
        throw new Error(t("folderNotWritable", { folder: chosen }));
      }
      if (!next.folders.includes(chosen)) next.folders = [...next.folders, chosen];
    }
    next.folder = chosen;
    writeFileSync(settingsFile(), JSON.stringify(next));
    o.changed();
  }

  async function setFast(id: unknown, on: boolean): Promise<void> {
    const m = find(id);
    // The last speed check measured the other way of writing.
    save(load().map((x) => (x.id === m.id ? { ...x, slow: !on, speed: undefined, speeds: undefined } : x)));
    // It applies the next time the model loads: at once when it isn't answering anything.
    await runner.stopIfQuiet(m.id);
    o.changed();
  }

  async function start(id: unknown): Promise<void> {
    const m = find(id);
    await runner.load(m.id);
    if (!m.tried) save(load().map((x) => (x.id === m.id ? { ...x, tried: true } : x)));
    o.changed();
  }

  async function speed(id: unknown): Promise<void> {
    const m = find(id);
    // Loading first, so the time it takes to read the weights isn't counted as reading the prompt.
    await runner.load(m.id);
    const s = await measureSpeed(m.id);
    const at = new Date().toISOString();
    // MLX runs on its own engine; GGUF models on the GPU engine in use, or the bundled one.
    const engine = m.engine === "mlx" ? "mlx" : (o.engines?.current()?.name ?? "bundled");
    save(load().map((x) => (x.id === m.id ? { ...x, tried: true, speed: { ...s, at, engine }, speeds: { ...x.speeds, [engine]: { ...s, at } } } : x)));
    o.changed();
  }

  /** Removes a model from the list; a downloaded one's files are deleted, a file of the user's own stays. */
  async function remove(id: unknown): Promise<boolean> {
    const list = load();
    const m = list.find((x) => x.id === id);
    if (!m) return false;
    await runner.stop(m.id);
    // Downloaded files are deleted where they were saved, which may be a models folder used before this one.
    if (m.managed && inOwnDir(m.path)) {
      // A split model's other parts sit beside the first one.
      const at = path.dirname(m.path);
      const split = /^(.*)-0*1-of-(\d+)\.gguf$/i.exec(path.basename(m.path));
      const parts = split ? Array.from({ length: Number(split[2]) }, (_, i) => path.join(at, `${split[1]}-${String(i + 1).padStart(5, "0")}-of-${split[2]}.gguf`)) : [m.path];
      for (const p of m.engine === "mlx" ? [m.path] : parts) await rm(p, { recursive: m.engine === "mlx", force: true });
      // The draft model goes too, unless another size of the same model uses it.
      if (m.draft && inOwnDir(m.draft.path) && !list.some((x) => x.id !== m.id && x.draft?.path === m.draft!.path)) await rm(m.draft.path, { force: true });
    }
    save(list.filter((x) => x.id !== m.id));
    o.changed();
    return true;
  }

  // ---- The optional GPU engines (local-engines.ts) ----

  /** Unloads models that aren't answering, so the next request loads them on the engine now in use. */
  const reloadQuiet = () => Promise.all(load().filter((m) => m.engine !== "mlx").map((m) => runner.stopIfQuiet(m.id)));

  /** Downloads and checks an engine in the download slot, so it shows, cancels and fails like a model's download. */
  async function installEngine(name: unknown, check = true): Promise<void> {
    if (!o.engines || !engineNameOk(name)) throw new Error(t("unknown"));
    const id = nextDownload++;
    dispatch({ type: "start", id, label: name.toUpperCase() });
    if (download.status !== "preparing" || download.id !== id) throw new Error(t("busy"));
    const ctl = new AbortController();
    downloadAbort = ctl;
    try {
      let resolved = false;
      await o.engines.install(name, ctl.signal, (done, total) => {
        if (!resolved) dispatch({ type: "resolved", id, label: name.toUpperCase(), quant: null, total });
        resolved = true;
        dispatch({ type: "progress", id, done });
      }, check);
      dispatch({ type: "finished", id });
      await reloadQuiet();
    } catch (e) {
      if (!ctl.signal.aborted) dispatch({ type: "failed", id, error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (downloadAbort === ctl) downloadAbort = null;
      o.changed();
    }
  }

  async function useEngine(name: unknown): Promise<void> {
    if (!o.engines || (name !== null && !engineNameOk(name))) throw new Error(t("unknown"));
    o.engines.use(name);
    await reloadQuiet();
    o.changed();
  }

  async function removeEngine(name: unknown): Promise<void> {
    if (!o.engines || !engineNameOk(name)) throw new Error(t("unknown"));
    if (busy(download)) throw new Error(t("busy"));
    const using = o.engines.current()?.name === name;
    if (using) await Promise.all(load().map((m) => runner.stop(m.id)));
    await o.engines.remove(name);
    o.changed();
  }

  function close(): void {
    runner.close();
    downloadAbort?.abort();
  }

  return {
    runner,
    load,
    find,
    plan,
    hardware,
    status,
    apiModels,
    search,
    files,
    startDownload,
    cancelDownload,
    dismiss: () => void dispatch({ type: "dismiss" }),
    get download() {
      return download;
    },
    addFile,
    useFound,
    installMlx,
    removeMlx,
    setSettings,
    setFolder,
    /** Where downloads and imports go now. */
    modelsDir: dir,
    setFast,
    start,
    speed,
    remove,
    installEngine,
    useEngine,
    removeEngine,
    close,
  };
}
