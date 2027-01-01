/**
 * Local models without the window (docs/product/local-models.md): the list of models, what this computer can run, Hugging
 * Face's search and downloads, and the gateway that loads a model when a request names it (local-runner.ts). The desktop
 * app (local-models.ts, with its IPC, native dialogs, keychain and MLX engine around it) and `ngtr models serve`
 * (cli/local-models.ts, docs/product/local-models.md#running-on-a-server) both run this one implementation, so the rules
 * that decide what fits, which file is downloaded and the context a model gets can't drift apart. Nothing here needs
 * the app.
 *
 * Models come from the user's own disk (picked, or found in Ollama's and LM Studio's folders; used in place) or are
 * downloaded from Hugging Face into `<data>/models` on the user's request. Callers name repositories, quantization names
 * and model ids, never paths or file addresses they made up; the rules are in local-rules.ts.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Locale } from "@/messages";

import { execFile } from "./start.js";
import { commandEnv } from "./code/rules.js";
import { readGguf, type GgufInfo } from "./gguf.js";
import { translator } from "./i18n.js";
import { IDLE, busy, transition, type DownloadEvent, type DownloadState } from "./local-download-machine.js";
import { HttpStatus, fetchFile } from "./local-fetch.js";
import { findModels, type FoundModel } from "./local-found.js";
import { MLX_BYTES, MLX_ENV, diskCacheEnv, mlxArgs, mlxFiles, mlxFolder, mlxFolderName } from "./local-mlx-rules.js";
import { BUNDLED_CATALOG, betterPick, type Catalog } from "@/lib/models/local-catalog";
import { LOAD_IN, LOAD_WHEN, type LoadIn, type LoadWhen } from "@/lib/models/local-load";

import {
  CONTEXT_CHOICES,
  chosenContext,
  cardOf,
  defaultGpu,
  draftFile,
  estimateSize,
  fitOf,
  groupQuants,
  hfOrigin,
  httpProblem,
  llamaArgs,
  residentEnv,
  memoryBudget,
  modelDownloadAllowed,
  modelIdFromName,
  needFor,
  notAModel,
  parseNvidiaSmi,
  parseWindowsCards,
  WINDOWS_CARDS,
  parseSearch,
  parseTree,
  pickQuant,
  repoIdOk,
  resolveUrl,
  searchUrl,
  suggestions,
  encoderFile,
  encoderFileName,
  type Engine,
  type Fit,
  type Hardware,
  SPEECH_TASKS,
  type Quant,
  type Weight,
} from "./local-rules.js";
import { type Engines } from "./local-engines.js";
import { engineNameOk } from "./local-engines-rules.js";
import { jobsOf, needsEncoder, type LocalJob, type Runs } from "./local-jobs.js";
import { sweepKept } from "./local-kept.js";
import { LocalRunner, type Launch } from "./local-runner.js";
import type { SearchJob } from "@/lib/models/local-jobs";
import { cleanCustom, type AdapterInfo, type CustomDraft, type CustomInfo, type CustomOptions } from "@/lib/models/local-custom";
import { MAX_SHARED, applyCustom, readShared, writeShared } from "./local-custom.js";
import { decide, speak, transcribe } from "./local-use.js";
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
  /**
   * Its encoder, a second file beside it (`mmproj`): with it a chat model reads images (docs/product/local-models.md#images)
   * or hears, and a speech model speaks or transcribes.
   */
  encoder?: { path: string; size: number };
  /** The repository was looked through and has no encoder. */
  noEncoder?: boolean;
  /** Reading images turned off by the user, for the memory the encoder takes. */
  blind?: boolean;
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
  /** A model of the user's own on top of another (`CustomModel`); everything about files is its base's. */
  custom?: CustomModel;
}

/** One of the user's own models (docs/product/local-models.md#your-own-models), in `<data>/local-custom.json`. */
export interface CustomModel {
  id: string;
  name: string;
  /** The model it runs, by id: never another custom one. */
  base: string;
  system: string;
  options: CustomOptions;
  /** A LoRA for the base, a copy in `<data>/adapters`, with the name its file had. */
  adapter?: { path: string; size: number; name: string };
  scale: number;
}

/** The choices for `cacheGb`, and the days an unused entry stays. */
const CACHE_GB = [0, 5, 10, 20];
const CACHE_DAYS = 7;

/** Settings for every local model, in `<data>/local-settings.json`. */
export interface LocalSettings {
  /** Unload a model nobody asked for this many minutes; 0 keeps it loaded. */
  /** Gigabytes of MLX conversations kept on disk; 0 keeps none. */
  cacheGb: number;
  idleMinutes: number;
  /** When the app's window loads the chosen model before a message asks for it, and for which of its places. */
  loadWhen: LoadWhen;
  loadIn: LoadIn;
  /** The context every model runs with, tokens (`CONTEXT_CHOICES`); 0 picks the largest that fits, per model. */
  context: number;
  /** Where downloads and imports go: a folder the user picked in the native dialog, or null for `<data>/models`. */
  folder: string | null;
  /**
   * Every models folder the app has written into, the default one aside. A downloaded model stays where it was saved when
   * the folder changes, and the app deletes a model's files only inside one of its own folders.
   */
  folders: string[];
  /** The models NeuralGTR itself speaks and listens with (null: its own small ones), and the voice, when the model names several. */
  speakWith: string | null;
  speakVoice: string | null;
  listenWith: string | null;
}
/** The choices Settings offers. */
export const IDLE_MINUTES = [5, 15, 30, 60, 0];

/** Settings as they were saved; what isn't one of the choices is the default. */
export function settingsFrom(saved: unknown): LocalSettings {
  const out: LocalSettings = { idleMinutes: 30, loadWhen: "open", loadIn: "both", context: 0, folder: null, folders: [], speakWith: null, speakVoice: null, listenWith: null, cacheGb: 0 };
  const s = (saved && typeof saved === "object" ? saved : {}) as Partial<LocalSettings>;
  if (IDLE_MINUTES.includes(s.idleMinutes!)) out.idleMinutes = s.idleMinutes!;
  if (CACHE_GB.includes(s.cacheGb!)) out.cacheGb = s.cacheGb!;
  if (LOAD_WHEN.includes(s.loadWhen!)) out.loadWhen = s.loadWhen!;
  if (LOAD_IN.includes(s.loadIn!)) out.loadIn = s.loadIn!;
  if (CONTEXT_CHOICES.includes(s.context!)) out.context = s.context!;
  if (typeof s.folder === "string" && path.isAbsolute(s.folder)) out.folder = s.folder;
  if (Array.isArray(s.folders)) out.folders = s.folders.filter((f): f is string => typeof f === "string" && path.isAbsolute(f));
  for (const k of ["speakWith", "speakVoice", "listenWith"] as const) if (typeof s[k] === "string") out[k] = s[k];
  return out;
}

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

const run = (file: string, args: string[], timeout = 4000) =>
  new Promise<string>((resolve) => execFile(file, args, { timeout, windowsHide: true }, (err, out) => resolve(err ? "" : String(out))));

let gpuProbe: Promise<Hardware["gpu"]> | null = null;

/** The GPU llama.cpp would use, read once: Apple silicon, an NVIDIA card (nvidia-smi), an AMD card's memory on Linux, or any card's on Windows. */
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
        return cardOf("AMD GPU", best);
      } catch {
        // no AMD card
      }
    }
    if (process.platform === "win32") return parseWindowsCards(await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_CARDS], 10_000));
    return null;
  })();
  return gpuProbe;
}

export type LocalCore = ReturnType<typeof createLocalCore>;

/** The file that says which model it is: itself, or the first weights of an MLX model's folder. */
function weightsOf(m: Pick<LocalModel, "path" | "engine">): string {
  if (m.engine !== "mlx") return m.path;
  const first = statSync(m.path, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(m.path).filter((f) => f.endsWith(".safetensors")).sort()[0] : undefined;
  return first ? path.join(m.path, first) : m.path;
}

/**
 * Whether deleting it here frees nothing: 0.7.0 took over the downloads of the app before it as the same files under names of its own, so
 * that app may still have it.
 */
export function sharedFile(m: Pick<LocalModel, "path" | "engine" | "managed">): boolean {
  return m.managed && (statSync(weightsOf(m), { throwIfNoEntry: false })?.nlink ?? 1) > 1;
}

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

  /**
   * A file or folder of ours that a list names by its full path. 0.7.0's data folder was called NeuralGTR Native, and the app has renamed it
   * since (docs/product/desktop-core.md#its-name): what was there is at the same place below today's.
   */
  function here(at: string): string {
    const rest = /[\\/]NeuralGTR Native[\\/](.+)$/.exec(at)?.[1];
    if (!rest || existsSync(at)) return at;
    const now = path.join(o.dataDir(), rest);
    return existsSync(now) ? now : at;
  }
  const allHere = (m: LocalModel): LocalModel => ({
    ...m,
    path: here(m.path),
    ...(m.encoder ? { encoder: { ...m.encoder, path: here(m.encoder.path) } } : {}),
    ...(m.draft ? { draft: { ...m.draft, path: here(m.draft.path) } } : {}),
  });

  const customFile = () => path.join(o.dataDir(), "local-custom.json");
  const adaptersDir = () => path.join(o.dataDir(), "adapters");
  function customs(): CustomModel[] {
    try {
      const list = JSON.parse(readFileSync(customFile(), "utf8")) as CustomModel[];
      return Array.isArray(list) ? list.map((c) => (c.adapter ? { ...c, adapter: { ...c.adapter, path: here(c.adapter.path) } } : c)) : [];
    } catch {
      return [];
    }
  }
  const saveCustoms = (list: CustomModel[]) => writeFileSync(customFile(), JSON.stringify(list, null, 2));

  /** Every model here: the ones with files of their own, then the user's own on top of them. */
  function load(): LocalModel[] {
    const list = loadBases();
    return [
      ...list,
      ...customs().flatMap((custom) => {
        const base = list.find((m) => m.id === custom.base);
        // One whose base or adapter isn't reachable (a disk that isn't connected) comes back with it.
        if (!base || (custom.adapter && !existsSync(custom.adapter.path))) return [];
        return [{ ...base, id: custom.id, name: custom.name, managed: false, custom }];
      }),
    ];
  }

  function loadBases(): LocalModel[] {
    try {
      const list = JSON.parse(readFileSync(listFile(), "utf8")) as LocalModel[];
      // A projector saved by an older build (it could download one as a model) can never load, so it isn't listed.
      return Array.isArray(list) ? list.map(allHere).filter((m) => existsSync(m.path) && !notAModel(m.path)) : [];
    } catch {
      return [];
    }
  }
  const save = (list: LocalModel[]) => writeFileSync(listFile(), JSON.stringify(list.filter((m) => !m.custom), null, 2));
  /** The entry whose files a model runs: itself, or a custom model's base. */
  const baseOf = (m: LocalModel): string => m.custom?.base ?? m.id;
  const find = (id: unknown): LocalModel => {
    const m = load().find((x) => x.id === id);
    if (!m) throw new Error(t("unknown"));
    return m;
  };

  function settings(): LocalSettings {
    try {
      const kept = settingsFrom(JSON.parse(readFileSync(settingsFile(), "utf8")));
      return { ...kept, folder: kept.folder && here(kept.folder), folders: kept.folders.map(here) };
    } catch {
      return settingsFrom(null);
    }
  }

  /** Headers already read, by path and size: the list is read on every change, a header only once. */
  const headers = new Map<string, GgufInfo | null>();
  function infoOf(m: Pick<LocalModel, "path" | "size" | "engine">): GgufInfo | null {
    const key = `${m.path}:${m.size}`;
    if (!headers.has(key)) headers.set(key, m.engine === "mlx" ? (mlxFolder(m.path)?.info ?? null) : readGguf(m.path));
    return headers.get(key)!;
  }

  /** The header of a model's encoder, when the file is here. */
  const encoderOf = (m: LocalModel): GgufInfo | null => (m.encoder && existsSync(m.encoder.path) ? infoOf(m.encoder) : null);

  /** What a model does, from its files (local-jobs.ts); most just chat. */
  const jobs = (m: LocalModel): LocalJob[] => jobsOf(m.engine ?? "llama", infoOf(m), encoderOf(m));
  const chats = (m: LocalModel) => jobs(m).includes("chat");
  const runsOf = (m: LocalModel): Runs => ({ engine: m.engine ?? "llama", jobs: loadsEncoder(m) ? jobs(m) : jobsOf(m.engine ?? "llama", infoOf(m), null) });

  /** Whether a model starts with its encoder. A chat model's can be turned off for its memory; a speech model is nothing without it. */
  const loadsEncoder = (m: LocalModel) => m.engine !== "mlx" && !!m.encoder && existsSync(m.encoder.path) && !(m.blind && chats(m));

  /** Whether a model reads images now. An encoder whose header can't be read is taken for an image encoder, the usual kind. */
  const sees = (m: LocalModel) => loadsEncoder(m) && (encoderOf(m)?.encodes?.sees ?? true);

  /** Reading images as Settings shows it: on, turned off, an encoder that can be downloaded ("get"), or not at all (null). */
  function images(m: LocalModel): "on" | "off" | "get" | null {
    if (m.engine === "mlx" || !chats(m)) return null;
    if (m.encoder && existsSync(m.encoder.path)) return !(encoderOf(m)?.encodes?.sees ?? true) ? null : m.blind ? "off" : "on";
    return m.managed && repoIdOk(m.repo) && !m.noEncoder ? "get" : null;
  }

  /**
   * What a model weighs here, its encoder included, the context it gets and whether it drafts. Its own prediction layers need a GPU to be worth
   * running and room beside the model; without either it still drafts from what is already in the context.
   */
  function plan(m: LocalModel, hw: Hardware): { weight: Weight; ctx: number; fast: boolean; draft: string | null; mtp: boolean; encoder: string | null } {
    const info = infoOf(m);
    if (m.engine === "mlx") {
      const weight = { size: m.size, info, bytesPerValue: MLX_BYTES };
      return { weight, ctx: chosenContext(weight, hw, settings().context), fast: false, draft: null, mtp: false, encoder: null };
    }
    const encoder = loadsEncoder(m) ? m.encoder!.path : null;
    const size = m.size + (encoder ? m.encoder!.size : 0) + (m.custom?.adapter?.size ?? 0);
    const alone: Weight = { size, info };
    const fast = !m.slow;
    if (fast && hw.gpu && m.draft && existsSync(m.draft.path)) {
      const weight = { size: size + m.draft.size, info };
      if (fitOf(weight, hw).level === "fits") return { weight, ctx: chosenContext(weight, hw, settings().context), fast, draft: m.draft.path, mtp: false, encoder };
    }
    return { weight: alone, ctx: chosenContext(alone, hw, settings().context), fast, draft: null, mtp: !!info?.mtp && !!hw.gpu, encoder };
  }

  /** What a model has read of the app's instructions (local-kept.ts). */
  const keptDir = () => path.join(o.dataDir(), "model-instructions");
  /** Changes when a file is replaced. */
  const stamp = (file: string) => {
    const s = statSync(file, { throwIfNoEntry: false });
    return s ? [s.size, s.mtimeMs] : null;
  };

  async function launch(id: string): Promise<Launch> {
    const m = find(id);
    const hw = await hardware();
    const p = plan(m, hw);
    const common = { need: needFor(p.weight, p.ctx), budget: memoryBudget(hw) };
    const env = commandEnv(process.env, path.dirname(m.path));
    if (m.engine === "mlx") {
      const python = o.mlx?.python();
      if (!python) throw new Error(t("noMlx"));
      const { cacheGb } = settings();
      const disk = cacheGb ? diskCacheEnv({ dir: cacheDir(), bytes: cacheGb * 1e9, model: `${m.path}:${m.size}` }) : null;
      return { ...common, file: python, args: (port) => mlxArgs({ model: m.path, port, ctx: p.ctx, disk: !!disk }), env: { ...env, ...MLX_ENV, ...disk }, alias: "default_model" };
    }
    // What the model itself lacks is said first: an engine wouldn't help.
    const does = jobs(m);
    if (needsEncoder(does) && !p.encoder) throw new Error(t("needsEncoder", { name: m.name }));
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
    // A model that doesn't chat gets no more context than it was trained for: past that its positions mean nothing.
    const only = does.includes("chat") ? null : does[0];
    const ctx = only ? Math.min(p.ctx, infoOf(m)?.trained ?? p.ctx) : p.ctx;
    const idle = o.idleMinutes ?? settings().idleMinutes;
    const started = { model: m.path, alias: m.id, ctx, fast: p.fast, mtp: p.mtp, draft: p.draft, encoder: p.encoder, adapter: m.custom?.adapter?.path, only };
    const kept = only ? undefined : { dir: keptDir(), engine: JSON.stringify([bin, stamp(bin), stamp(m.path), started, m.custom?.scale]) };
    if (kept) mkdirSync(kept.dir, { recursive: true, mode: 0o700 });
    return {
      ...common,
      file: bin,
      args: (port) => llamaArgs({ ...started, port, kept: kept?.dir }),
      env: { ...env, ...residentEnv(idle) },
      onCrash,
      kept,
      ...(m.custom?.adapter ? { adapterScale: m.custom.scale } : {}),
    };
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

  /**
   * A model the chat picker offers without being asked: one that should run here, or that the user started by hand.
   * Never one that can't chat (an embedding, speech or decision model).
   */
  const offered = (m: LocalModel, hw: Hardware) => chats(m) && (m.tried === true || fitOf(plan(m, hw).weight, { ...hw, freeDisk: null }).level !== "too-big");

  /** The last answer of `hardware()`, for the gateway's list of models, which doesn't wait for it. */
  let known: Hardware | null = null;
  const runner = new LocalRunner({
    launch,
    models: () => load().map((m) => ({ id: m.id, context: known ? plan(m, known).ctx : undefined, images: sees(m) })),
    kind: (id) => {
      const m = load().find((x) => x.id === id);
      return m ? runsOf(m) : { engine: "llama", jobs: ["chat"] };
    },
    // With an adapter it needs an engine of its own; without one, its base's answers for both, so the weights load once.
    custom: (id) => {
      const custom = customs().find((c) => c.id === id);
      return custom ? { runs: custom.adapter ? custom.id : custom.base, apply: (at, body) => applyCustom(at, body, custom) } : null;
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
      cannot: (what) => t("cannot", { what }),
    },
  });

  /** The models other programs may name, as the local API lists them. */
  const apiModels = () =>
    load().map((m) => ({ id: m.id, name: m.name, context: known ? plan(m, known).ctx : undefined, images: sees(m), ...runsOf(m) }));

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

  /** A custom model as the page sees it: never where its adapter is. */
  function customInfo(m: LocalModel, list: LocalModel[]): CustomInfo | undefined {
    const c = m.custom;
    if (!c) return undefined;
    return { base: c.base, baseName: list.find((x) => x.id === c.base)?.name ?? c.base, system: c.system, options: c.options, scale: c.scale, adapter: c.adapter ? { name: c.adapter.name, size: c.adapter.size } : null };
  }

  /** The model NeuralGTR speaks or listens with, while it is here and does that. */
  function using(job: "speak" | "listen"): string | null {
    const id = settings()[job === "speak" ? "speakWith" : "listenWith"];
    const m = load().find((x) => x.id === id);
    return m && runsOf(m).jobs.includes(job) ? m.id : null;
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
          // The page needs to know what the encoder adds, not where it is.
          encoder: undefined,
          images: images(m),
          custom: customInfo(m, list),
          shared: sharedFile(m) || undefined,
          engine: m.engine ?? "llama",
          fit: fitOf(p.weight, { ...hw, freeDisk: null }),
          context: p.ctx,
          offered: offered(m, hw),
          jobs: jobs(m),
          // How it drafts: with its own prediction layers, from the context only, or not at all (MLX).
          drafts: m.engine === "mlx" || !chats(m) ? null : p.draft || p.mtp ? "predicts" : "repeats",
          running: state && { ready: state === "ready" },
        };
      }),
      // Ollama's and LM Studio's, minus the ones already added.
      found: findModels({ home: os.homedir(), platform: process.platform, env: process.env })
        .filter((f) => !list.some((m) => m.path === f.path))
        .filter((f) => f.engine !== "mlx" || mlxOn())
        .map((f) => ({ id: f.id, name: f.name, size: f.size, app: f.app, engine: f.engine, chats: jobsOf(f.engine, infoOf(f), null).includes("chat"), fit: fitOf({ size: f.size }, { ...hw, freeDisk: null }) })),
      mlx: { available: mlxOn(), installed: !!o.mlx?.python(), outdated: mlxOn() && !!o.mlx?.outdated() },
      engines: o.engines ? await o.engines.status() : null,
      cache: { gb: settings().cacheGb, size: cacheFiles().reduce((n, f) => n + f.size, 0) },
      settings: { idleMinutes: settings().idleMinutes, loadWhen: settings().loadWhen, loadIn: settings().loadIn, context: settings().context, speakWith: using("speak"), speakVoice: settings().speakVoice, listenWith: using("listen") },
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

  async function search(query: string, engine: Engine, job: SearchJob = "chat") {
    if (!query || query.length > 100) throw new Error(t("emptySearch"));
    const hw = await hardware();
    const results = parseSearch(await hfJson(searchUrl(query, engine, HF_ORIGIN, job)), job);
    return results.map((r) => {
      const size = r.params ? estimateSize(r.params) : null;
      return { ...r, engine, size, fit: size ? fitOf({ size }, hw) : null };
    });
  }

  /** A repository's files for an engine: GGUF quantizations with the draft model beside them, or an MLX model as a whole. */
  async function quantsOf(repo: string, engine: Engine): Promise<{ quants: Quant[]; draft: { path: string; size: number } | null; files: { path: string; size: number }[]; gated: boolean; speech: boolean }> {
    const [tree, info] = await Promise.all([
      hfJson(`${HF_ORIGIN}/api/models/${repo}/tree/main?recursive=true`),
      hfJson(`${HF_ORIGIN}/api/models/${repo}?expand[]=gated&expand[]=pipeline_tag&expand[]=tags`).catch(() => null),
    ]);
    const { pipeline_tag: tag, tags } = (info ?? {}) as { pipeline_tag?: unknown; tags?: unknown };
    const speech = SPEECH_TASKS.some((x) => tag === x || (Array.isArray(tags) && tags.includes(x)));
    const gated = !!info && typeof info === "object" && [true, "auto", "manual"].includes((info as { gated?: unknown }).gated as never);
    if (engine === "mlx") {
      const files = mlxFiles(tree);
      const quant = /(\d+(?:\.\d+)?-?bit|bf16|fp16|MXFP4[\w-]*)/i.exec(repo.split("/")[1])?.[1] ?? "MLX";
      return { quants: files.length ? [{ quant, files, size: files.reduce((n, f) => n + f.size, 0) }] : [], draft: null, files: [], gated, speech };
    }
    const files = parseTree(tree);
    return { quants: groupQuants(files), draft: draftFile(files), files, gated, speech };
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
        let last = 0;
        await fetchFile(p.url, part, p.size, signal, (bytes) => {
          done += bytes;
          if (Date.now() - last > 400) {
            last = Date.now();
            dispatch({ type: "progress", id, done });
          }
        });
        await rename(part, dest);
      } catch (err) {
        await rm(part, { force: true });
        if (signal.aborted) throw err;
        if (err instanceof HttpStatus) throw httpError(err.status);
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
      let added: LocalModel["encoder"];
      let noEncoder = false;
      // The first MLX model brings the engine; the page said so before the click.
      if (engine === "mlx" && !o.mlx?.python())
        await o.mlx!.install(ctl.signal).catch((e) => Promise.reject(ctl.signal.aborted ? e : new Error(t("mlxFailed", { error: e instanceof Error ? e.message : String(e) }))));
      if (repoIdOk(repo)) {
        const { quants, draft: predictor, files, speech } = await quantsOf(repo, engine);
        const hw = await hardware();
        const q = typeof a.file === "string" ? quants.find((x) => x.files[0].path === a.file) : pickQuant(quants, hw);
        if (!q) throw new Error(quants.length ? t("fileGone") : t("noFiles"));
        quant = q.quant;
        const into = engine === "mlx" ? `${mlxFolderName(repo)}${path.sep}` : "";
        parts = q.files.map((f) => ({ url: resolveUrl(repo, f.path, HF_ORIGIN), name: into + path.basename(f.path), size: f.size }));
        // Its encoder comes along unless the model runs worse with it or the disk is too full (Settings can get it later); a speech model needs it.
        const encoder = engine === "mlx" ? null : encoderFile(files, q.files[0].path);
        noEncoder = engine !== "mlx" && !encoder;
        if (speech && !encoder) throw new Error(t("noSpeechFile", { name: label }));
        const both = encoder && fitOf({ size: q.size + encoder.size }, hw);
        if (encoder && both && (speech || (both.level === fitOf(q, hw).level && !both.diskShort))) {
          added = { path: path.join(dir(), encoderFileName(repo, encoder.path)), size: encoder.size };
          parts.push({ url: resolveUrl(repo, encoder.path, HF_ORIGIN), name: path.basename(added.path), size: encoder.size });
        }
        // Its prediction layers come along when there is a GPU to run them on and room for them.
        const all = predictor && hw.gpu && fitOf({ size: q.size + (added?.size ?? 0) + predictor.size }, hw);
        if (predictor && all && all.level === "fits" && !all.diskShort) {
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
      const addOns = (draft?.size ?? 0) + (added?.size ?? 0);
      const weights = parts.reduce((n, p) => n + p.size, 0) - addOns;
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
        size: total ? total - addOns : statSync(file).size,
        managed: true,
        ...(engine === "mlx" ? { engine } : {}),
        ...(repoIdOk(repo) ? { repo, quant: quant ?? undefined } : {}),
        ...(draft ? { draft } : {}),
        ...(added ? { encoder: added } : {}),
        ...(noEncoder ? { noEncoder } : {}),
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
    // A download saves its model's add-ons before the model is listed.
    if (busy(download)) return;
    let names: string[];
    try {
      names = readdirSync(defaultDir());
    } catch {
      return;
    }
    const list = load();
    const used = new Set(list.flatMap((m) => [m.path, m.draft?.path, m.encoder?.path]));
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
    if (readGguf(file)?.adapter) throw new Error(t("isAdapter"));
    const list = load();
    const had = list.find((m) => m.path === file);
    if (had) return had.id;
    const id = modelIdFromName(path.basename(file), list.map((m) => m.id));
    // Only a file an import made is the app's to delete; the user's own stays even in a models folder they picked.
    const managed = !!from && inOwnDir(file);
    const encoder = from ? undefined : encoderBeside(file);
    save([...list, { id, name: path.basename(file, ".gguf"), path: file, size: statSync(file).size, managed, ...(from?.repo ? { repo: from.repo } : {}), ...(from?.quant ? { quant: from.quant } : {}), ...(encoder ? { encoder } : {}) }]);
    o.changed();
    return id;
  }

  /** The encoder in the same folder as the user's own file, when it was made for this model (their vectors match). */
  function encoderBeside(file: string): LocalModel["encoder"] {
    const at = path.dirname(file);
    const width = readGguf(file)?.width;
    if (!width) return undefined;
    const beside = readdirSync(at)
      .filter((f) => /\.gguf$/i.test(f) && /mmproj/i.test(f))
      .filter((f) => readGguf(path.join(at, f))?.width === width)
      .map((f) => ({ path: f, size: statSync(path.join(at, f)).size }));
    const encoder = encoderFile(beside);
    return encoder ? { path: path.join(at, encoder.path), size: encoder.size } : undefined;
  }

  /** Adds one of Ollama's or LM Studio's models, used in place. */
  function useFound(wanted: unknown): string {
    const list = load();
    const f = findModels({ home: os.homedir(), platform: process.platform, env: process.env }).find((x) => x.id === wanted);
    if (!f) throw new Error(t("unknown"));
    const had = list.find((m) => m.path === f.path);
    if (had) return had.id;
    if (f.engine === "llama" && !readGguf(f.path)) throw new Error(t("unreadable", { name: f.name }));
    const id = modelIdFromName(f.name.replaceAll(/[:/]/g, "-"), list.map((m) => m.id));
    save([...list, { id, name: f.name, path: f.path, size: f.size, managed: false, app: f.app, ...(f.engine === "mlx" ? { engine: f.engine } : {}), ...(f.encoder ? { encoder: f.encoder } : {}) }]);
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
  async function setSettings(a: { idleMinutes?: unknown; loadWhen?: unknown; loadIn?: unknown; context?: unknown; speakWith?: unknown; speakVoice?: unknown; listenWith?: unknown; cacheGb?: unknown }): Promise<void> {
    const next = settings();
    if (a.idleMinutes !== undefined) {
      if (!IDLE_MINUTES.includes(a.idleMinutes as number)) throw new Error("Invalid setting.");
      next.idleMinutes = a.idleMinutes as number;
    }
    if (a.loadWhen !== undefined) {
      if (!LOAD_WHEN.includes(a.loadWhen as LoadWhen)) throw new Error("Invalid setting.");
      next.loadWhen = a.loadWhen as LoadWhen;
    }
    if (a.loadIn !== undefined) {
      if (!LOAD_IN.includes(a.loadIn as LoadIn)) throw new Error("Invalid setting.");
      next.loadIn = a.loadIn as LoadIn;
    }
    const cacheChanged = a.cacheGb !== undefined && a.cacheGb !== next.cacheGb;
    if (a.cacheGb !== undefined) {
      if (!CACHE_GB.includes(a.cacheGb as number)) throw new Error("Invalid setting.");
      next.cacheGb = a.cacheGb as number;
    }
    const contextChanged = a.context !== undefined && a.context !== next.context;
    if (a.context !== undefined) {
      if (!CONTEXT_CHOICES.includes(a.context as number)) throw new Error("Invalid setting.");
      next.context = a.context as number;
    }
    for (const [key, job] of [["speakWith", "speak"], ["listenWith", "listen"]] as const) {
      if (a[key] === undefined) continue;
      if (a[key] !== null && !runsOf(find(a[key])).jobs.includes(job)) throw new Error("Invalid setting.");
      // Another model has other voices.
      if (key === "speakWith" && a[key] !== next[key]) next.speakVoice = null;
      next[key] = a[key] as string | null;
    }
    if (a.speakVoice !== undefined) {
      if (a.speakVoice !== null && (typeof a.speakVoice !== "string" || a.speakVoice.length > 100)) throw new Error("Invalid setting.");
      next.speakVoice = a.speakVoice;
    }
    writeFileSync(settingsFile(), JSON.stringify(next));
    if (cacheChanged) await clearCache();
    if (contextChanged) await Promise.all(load().map((m) => runner.stopIfQuiet(m.id)));
    o.changed();
  }

  // ---- MLX conversations remembered on disk (docs/product/local-models.md#conversations-remembered-on-disk) ----

  const cacheDir = () => path.join(o.dataDir(), "mlx-conversations");
  const cacheFiles = () => {
    try {
      return readdirSync(cacheDir()).flatMap((n) => {
        const file = path.join(cacheDir(), n);
        const s = statSync(file, { throwIfNoEntry: false });
        return s ? [{ file, size: s.size, used: s.mtimeMs }] : [];
      });
    } catch {
      return [];
    }
  };

  /** Deletes all of it. The engines stop first: a running one would write what it holds when it stops later. */
  async function clearCache(): Promise<void> {
    await Promise.all(load().filter((m) => m.engine === "mlx").map((m) => runner.stop(m.id)));
    await rm(cacheDir(), { recursive: true, force: true });
    o.changed();
  }

  /** Drops what no conversation has used for a week, when the app starts. An entry's two files go together: the weights' date counts. */
  function sweepCache(): void {
    sweepKept(keptDir());
    const old = cacheFiles().filter((f) => f.file.endsWith(".safetensors") && f.used < Date.now() - CACHE_DAYS * 86_400_000);
    for (const { file } of old) for (const f of [file, file.replace(/safetensors$/, "json")]) rmSync(f, { force: true });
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

  /** A changed setting applies the next time a model loads: at once for it, and its custom ones, when they aren't answering. */
  const reload = (id: string) => Promise.all([id, ...customs().filter((c) => c.adapter && c.base === id).map((c) => c.id)].map((x) => runner.stopIfQuiet(x)));

  async function setFast(id: unknown, on: boolean): Promise<void> {
    const m = find(id);
    // The last speed check measured the other way of writing.
    save(load().map((x) => (x.id === m.id ? { ...x, slow: !on, speed: undefined, speeds: undefined } : x)));
    await reload(m.id);
    o.changed();
  }

  /** Turns reading images on or off for a model whose encoder is here; it applies the next time the model loads. */
  async function setImages(id: unknown, on: boolean): Promise<void> {
    const m = find(id);
    save(load().map((x) => (x.id === m.id ? { ...x, blind: !on } : x)));
    await reload(m.id);
    o.changed();
  }

  /** Downloads the image encoder of a model that came without it, in the download slot, so it shows, cancels and fails like one. */
  async function getImages(modelId: unknown): Promise<void> {
    const m = find(modelId);
    const repo = m.repo;
    if (images(m) !== "get" || !repoIdOk(repo)) throw new Error(t("noImages", { name: m.name }));
    const id = nextDownload++;
    dispatch({ type: "start", id, label: m.name });
    if (download.status !== "preparing" || download.id !== id) throw new Error(t("busy"));
    const ctl = new AbortController();
    downloadAbort = ctl;
    const update = (change: Partial<LocalModel>) => save(load().map((x) => (x.id === m.id ? { ...x, ...change } : x)));
    try {
      const { quants, files } = await quantsOf(repo, "llama");
      const encoder = encoderFile(files, quants.find((q) => q.quant === m.quant)?.files[0].path);
      if (!encoder) {
        update({ noEncoder: true });
        throw new Error(t("noImages", { name: m.name }));
      }
      const { freeDisk } = await hardware();
      if (freeDisk !== null && freeDisk < encoder.size + 1e9) throw new Error(t("noDisk", { need: Math.ceil(encoder.size / 1e9), free: Math.floor(freeDisk / 1e9) }));
      const file = path.join(dir(), encoderFileName(repo, encoder.path));
      dispatch({ type: "resolved", id, label: m.name, quant: null, total: encoder.size });
      await fetchFiles(id, [{ url: resolveUrl(repo, encoder.path, HF_ORIGIN), name: path.basename(file), size: encoder.size }], ctl.signal);
      update({ encoder: { path: file, size: encoder.size }, blind: false });
      dispatch({ type: "finished", id });
      await reload(m.id);
    } catch (err) {
      if (!ctl.signal.aborted) dispatch({ type: "failed", id, error: err instanceof Error ? err.message : String(err) });
    } finally {
      if (downloadAbort === ctl) downloadAbort = null;
      o.changed();
    }
  }

  async function start(id: unknown): Promise<void> {
    const m = find(id);
    await runner.load(m.id);
    if (!m.tried) save(load().map((x) => (x.id === baseOf(m) ? { ...x, tried: true } : x)));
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

  /** The gateway, for NeuralGTR's own use of a model that is here. */
  function ask(id: unknown): { gateway: { url: string; key: string }; model: string } {
    const m = find(id);
    if (!runner.gateway) throw new Error(t("noServer"));
    return { gateway: runner.gateway, model: m.id };
  }
  const voices = (id: unknown): Promise<string[]> => runner.voices(find(id).id);
  const speakText = (a: Record<string, unknown>) => {
    const { gateway, model } = ask(a.id);
    return speak(gateway, model, a);
  };
  const transcribeAudio = (a: Record<string, unknown>) => {
    const { gateway, model } = ask(a.id);
    return transcribe(gateway, model, a);
  };
  const decideOn = (a: Record<string, unknown>) => {
    const { gateway, model } = ask(a.id);
    return decide(gateway, model, a);
  };

  // ---- Your own models (docs/product/local-models.md#your-own-models) ----

  /** Adapters picked or opened but not saved in a model yet, by the token the page names them with. */
  const picked = new Map<string, { path: string; size: number; name: string; arch: string }>();
  const NOT_VALID = "Invalid model.";

  /** Deletes adapter copies no model uses. One being edited in a window keeps its file through `picked`. */
  function sweepAdapters(): void {
    let names: string[] = [];
    try {
      names = readdirSync(adaptersDir());
    } catch {
      // none yet
    }
    const used = new Set([...customs().map((c) => c.adapter?.path), ...[...picked.values()].map((p) => p.path)]);
    for (const file of names.map((n) => path.join(adaptersDir(), n))) if (!used.has(file)) rmSync(file, { force: true });
  }

  /** Reads an adapter file and holds it under a token. Only a LoRA in GGUF works: llama.cpp reads no other. */
  function holdAdapter(file: string, name = path.basename(file)): AdapterInfo {
    const info = readGguf(file);
    if (info?.adapter !== "lora") throw new Error(t("notAnAdapter", { name }));
    const token = randomUUID();
    const size = statSync(file).size;
    picked.set(token, { path: file, size, name: name.slice(0, 200), arch: info.arch });
    return { token, name, size };
  }

  /** Makes a custom model, or changes the one `id` names. `adapter` is a token, null for none, or missing to keep the one it has. */
  async function saveCustom(a: Record<string, unknown>): Promise<string> {
    const own = cleanCustom(a);
    const old = a.id === undefined ? null : find(a.id).custom;
    if (!own || old === undefined || (a.adapter !== undefined && a.adapter !== null && typeof a.adapter !== "string")) throw new Error(NOT_VALID);
    const base = find(a.base);
    if (base.custom || !chats(base)) throw new Error(NOT_VALID);
    const arch = infoOf(base)?.arch;
    let adapter = a.adapter === undefined ? old?.adapter : undefined;
    if (typeof a.adapter === "string") {
      const from = picked.get(a.adapter);
      if (!from) throw new Error(t("adapterGone"));
      if (base.engine !== "mlx" && from.arch !== arch) throw new Error(t("adapterMismatch", { adapter: from.name, name: base.name }));
      if (base.engine !== "mlx") {
        // A copy of the app's own: the user's file may move, and an engine option can't take every path.
        const dest = path.dirname(from.path) === adaptersDir() ? from.path : path.join(adaptersDir(), `${randomUUID()}.gguf`);
        await mkdir(adaptersDir(), { recursive: true });
        if (dest !== from.path) await copyFile(from.path, dest);
        adapter = { path: dest, size: from.size, name: from.name };
      }
    }
    if ((adapter || typeof a.adapter === "string") && base.engine === "mlx") throw new Error(t("adapterNoMlx"));
    if (adapter && infoOf({ path: adapter.path, size: adapter.size })?.arch !== arch) throw new Error(t("adapterMismatch", { adapter: adapter.name, name: base.name }));
    // An engine started with the old adapter is done; without one the change is in the next request already.
    if (old?.adapter) await runner.stop(old.id);
    const list = customs();
    const id = old?.id ?? modelIdFromName(own.name, [...load(), ...list].map((m) => m.id));
    const next: CustomModel = { ...own, id, base: base.id, ...(adapter ? { adapter } : {}) };
    saveCustoms(old ? list.map((c) => (c.id === id ? next : c)) : [...list, next]);
    if (typeof a.adapter === "string") picked.delete(a.adapter);
    sweepAdapters();
    o.changed();
    return id;
  }

  async function removeCustom(c: CustomModel): Promise<boolean> {
    // Its base stays loaded: other chats may be on it.
    if (c.adapter) await runner.stop(c.id);
    saveCustoms(customs().filter((x) => x.id !== c.id));
    sweepAdapters();
    o.changed();
    return true;
  }

  /** A custom model as one file to give to someone else: its base is named, not included. */
  async function shareCustom(id: unknown): Promise<{ name: string; data: Buffer }> {
    const { custom, repo, quant } = find(id);
    if (!custom) throw new Error(NOT_VALID);
    const { name, system, options, scale, adapter } = custom;
    const base = { name: find(custom.base).name, repo: repo ?? null, quant: quant ?? null };
    return { name, data: writeShared({ name, system, options, scale, base, adapter: adapter ? { name: adapter.name, data: await readFile(adapter.path) } : null }) };
  }

  /** Reads such a file into the editor's fields. Nothing is saved until the user has seen them and says so. */
  async function openShared(file: string): Promise<CustomDraft> {
    const shared = statSync(file).size > MAX_SHARED ? null : readShared(await readFile(file));
    if (!shared) throw new Error(t("notShared"));
    const { base: wants, adapter, ...own } = shared;
    let info: AdapterInfo | null = null;
    if (adapter) {
      await mkdir(adaptersDir(), { recursive: true });
      const at = path.join(adaptersDir(), `${randomUUID()}.gguf`);
      await writeFile(at, adapter.data);
      try {
        info = holdAdapter(at, adapter.name);
      } catch (e) {
        await rm(at, { force: true });
        throw e;
      }
    }
    // The same model at any size will do; the size it was made on first.
    const same = load().filter((m) => !m.custom && wants.repo !== null && m.repo === wants.repo);
    const base = same.find((m) => m.quant === wants.quant) ?? same[0];
    return { ...own, base: base?.id ?? null, wants: { ...wants, repo: repoIdOk(wants.repo) ? wants.repo : null }, adapter: info };
  }

  /** Removes a model from the list; a downloaded one's files are deleted, a file of the user's own stays. */
  async function remove(id: unknown): Promise<boolean> {
    const list = load();
    const m = list.find((x) => x.id === id);
    if (!m) return false;
    if (m.custom) return removeCustom(m.custom);
    const users = customs().filter((c) => c.base === m.id).map((c) => c.name);
    if (users.length) throw new Error(t("usedByCustom", { name: m.name, names: users.join(", ") }));
    await runner.stop(m.id);
    // Downloaded files are deleted where they were saved, which may be a models folder used before this one.
    if (m.managed && inOwnDir(m.path)) {
      // A split model's other parts sit beside the first one.
      const at = path.dirname(m.path);
      const split = /^(.*)-0*1-of-(\d+)\.gguf$/i.exec(path.basename(m.path));
      const parts = split ? Array.from({ length: Number(split[2]) }, (_, i) => path.join(at, `${split[1]}-${String(i + 1).padStart(5, "0")}-of-${split[2]}.gguf`)) : [m.path];
      try {
        for (const p of m.engine === "mlx" ? [m.path] : parts) await rm(p, { recursive: m.engine === "mlx", force: true });
      } catch (e) {
        // Windows may refuse to delete a file that a program has open, also when it is open under its other name (sharedFile).
        if (["EBUSY", "EPERM", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "") && sharedFile(m)) throw new Error(t("openElsewhere", { name: m.name }), { cause: e });
        throw e;
      }
      // The draft model and the encoder go too, unless another size of the same model uses them.
      for (const add of ["draft", "encoder"] as const) {
        const file = m[add]?.path;
        if (file && inOwnDir(file) && !list.some((x) => x.id !== m.id && x[add]?.path === file)) await rm(file, { force: true });
      }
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
    setImages,
    getImages,
    start,
    speed,
    voices,
    speakText,
    transcribeAudio,
    decideOn,
    remove,
    holdAdapter,
    saveCustom,
    shareCustom,
    openShared,
    clearCache,
    sweepCache,
    installEngine,
    useEngine,
    removeEngine,
    close,
  };
}
