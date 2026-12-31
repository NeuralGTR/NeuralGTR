"use client";

import type { CustomInfo } from "@/lib/models/local-custom";
import type { LocalJob } from "@/lib/models/local-jobs";
import type { LoadSettings } from "@/lib/models/local-load";
import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { deviceKeysReady } from "@/lib/desktop/device-keys";
import { deviceConnections, setDeviceConnections } from "@/lib/models/device-providers";
import { isLocalLabel, LOCAL_PREFIX, localConnectionId, localLabel, setLocalStates, setOwnSampling } from "@/lib/models/local-label";
import { MAX_LOCAL_CONNECTIONS, normalizeConnection, parseExternalId, type DeviceConnection } from "@/lib/models/providers";

/**
 * Local models in NeuralGTR Desktop (docs/product/local-models.md): models that run on this computer behind the
 * app's own gateway on loopback. Each one is one of this device's own connections ("This Mac: name"), so chats and Code
 * use it like any other provider and nothing leaves the computer; asking it something loads it
 * (docs/product/local-models.md#loading-and-unloading).
 */

/** Whether a model fits this computer (desktop/src/local-rules.ts `fitOf`). Too big is a warning; any model may be downloaded. */
export interface Fit {
  level: "fits" | "tight" | "too-big";
  /** Estimated memory to run it, bytes. */
  need: number;
  /** What it was measured against: the GPU's memory, or this computer's. */
  memory: number;
  gpu: boolean;
  diskShort: boolean;
}

export interface Hardware {
  platform: string;
  arch: string;
  memory: number;
  cpus: number;
  gpu: { name: string; vram: number; unified: boolean } | null;
  freeDisk: number | null;
}

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  size: number;
  managed: boolean;
  repo?: string;
  quant?: string;
  /** Another app's file, used where it is. */
  app?: "Ollama" | "LM Studio";
  engine: Engine;
  fit: Fit;
  /** The context it runs with here, tokens. */
  context: number;
  /** In the picker: it chats, and it should run here or the user started it by hand once. */
  offered: boolean;
  /** What it does (desktop/src/local-jobs.ts); one that doesn't chat is tried on its own and answers in the local API. */
  jobs: LocalJob[];
  /** One of the user's own, on top of another model here (lib/models/local-custom.ts). */
  custom?: CustomInfo;
  /** How it writes ahead (docs/product/local-models.md#faster-replies); null when its engine can't. */
  drafts: "predicts" | "repeats" | null;
  /** The user turned that off. */
  slow?: boolean;
  /** Reading images: on, turned off, its image encoder can be downloaded ("get"), or it can't (docs/product/local-models.md#images). */
  images: "on" | "off" | "get" | null;
  running: { ready: boolean } | null;
  /** The Electron app has the same file, so deleting it here frees no space (docs/product/desktop.md#the-electron-app). */
  shared?: boolean;
  /**
   * The last speed check here, tokens a second (docs/product/local-models.md#speed-check), when it ran and on which
   * engine ("bundled", a GPU engine's name, or "mlx").
   */
  speed?: { read: number; write: number; at: string; engine?: string };
  /** The last check on each engine, to show what a GPU engine changed. */
  speeds?: Record<string, { read: number; write: number; at: string }>;
}

export type Engine = "llama" | "mlx";

/** A model another app downloaded, not added yet. */
export interface FoundModel {
  id: string;
  name: string;
  size: number;
  /** The app's name, in the user's language. */
  app: string;
  engine: Engine;
  /** It writes, and doesn't only turn text into numbers, as one for search does. */
  chats: boolean;
  fit: Fit;
}

import type { Score } from "./local-catalog";
export type { Score };

/** A curated model for this computer, with the size `pickQuant` chose (desktop/src/local-rules.ts `suggestions`). */
export interface Suggestion {
  repo: string;
  name: string;
  quant: string;
  size: number;
  fit: Fit;
  recommended: boolean;
  score: Score | null;
  top: boolean;
  /** Higher is better (web/src/lib/models/local-catalog.ts). */
  rank: number;
  /** The day it joined the recommendations, YYYY-MM-DD. */
  added: string;
}

/** The optional CUDA and ROCm engines (desktop/src/local-engines.ts, docs/product/local-models.md#faster-gpu-engines). */
export type GpuEngineName = "cuda-13" | "cuda-12" | "rocm";
export interface EnginesStatus {
  /** The engine this computer would get, or why none. */
  offer: { engine: GpuEngineName; gpu: string } | { engine: null; reason: "none" } | { engine: null; reason: "driver"; gpu: string; driver: string } | { engine: null; reason: "rocm"; gpu: string };
  /** The engine models run on; null: the bundled one. */
  using: GpuEngineName | null;
  /** The last engine that stopped while loading a model, which sent models back to the bundled one. */
  failed: { name: GpuEngineName; log: string; at: string } | null;
  engines: { name: GpuEngineName; gpu: "nvidia" | "amd"; size: number; installed: boolean; outdated: boolean; devices: string[] }[];
}

/** The main process's download (desktop/src/local-download-machine.ts), shown as it is. */
export type DownloadState =
  | { status: "idle" }
  | { status: "preparing"; id: number; label: string }
  | { status: "downloading"; id: number; label: string; quant: string | null; done: number; total: number }
  | { status: "failed"; id: number; label: string; error: string };

export const downloadBusy = (d: DownloadState) => d.status === "preparing" || d.status === "downloading";

/** Why an import failed (desktop/src/local-convert-rules.ts `ImportError`). */
export type ImportError = "source" | "disk" | "no-uv" | "no-quantize" | "converter-download" | "converter-checksum" | "convert" | "unsupported" | "quantize" | "download" | "gated";
export type ImportStep = "converter" | "download" | "convert" | "quantize";

/**
 * Importing Safetensors weights (docs/product/local-models.md#importing-safetensors-weights), as the main process
 * reports it (desktop/src/local-convert-machine.ts `view`): one at a time, with the sizes and the fit before it starts.
 */
export type ImportView =
  | { status: "idle" }
  | { status: "checking"; source: string }
  | {
      status: "checked";
      source: string;
      remote: boolean;
      quant: string;
      quants: readonly string[];
      uv: boolean;
      params: number;
      download: number;
      converted: number;
      result: number;
      disk: number;
      fit: Fit;
      diskShort: boolean;
    }
  | { status: "working"; source: string; quant: string; step: ImportStep; progress: number | null }
  | { status: "done"; name: string; size: number }
  | { status: "failed"; error: ImportError; detail: string };

export interface LocalStatus {
  /** llama-server's path, or null when it isn't installed. */
  server: string | null;
  hardware: Hardware;
  /** The address and key every local model is reached at. */
  gateway: { url: string; key: string } | null;
  models: LocalModel[];
  found: FoundModel[];
  /** Apple's engine: whether it can run here, is installed, or needs the app's newer version. */
  mlx: { available: boolean; installed: boolean; outdated: boolean };
  /** Null where there are none to offer (the browser). */
  engines: EnginesStatus | null;
  /** `context` 0 is automatic (desktop/src/local-rules.ts `CONTEXT_CHOICES`). */
  /** Gigabytes of MLX conversations kept on disk (0 = none), and how many bytes they take now. */
  cache: { gb: number; size: number };
  settings: { idleMinutes: number; context: number; speakWith: string | null; speakVoice: string | null; listenWith: string | null } & LoadSettings;
  /** Where new downloads and imports are saved; `custom` when the user picked it (Settings → Local models). */
  folder: { path: string; custom: boolean };
  suggestions: Suggestion[];
  /** The recommended model that beats every recommended one here, if any (web/src/lib/models/local-catalog.ts `betterPick`). */
  better: Suggestion | null;
  /** The day the recommendations in use last changed. */
  catalogUpdated: string;
  download: DownloadState;
}

/** One Hugging Face search result, with a size estimate at Q4_K_M from its parameters (null when unknown). */
export interface SearchResult {
  repo: string;
  engine: Engine;
  downloads: number;
  likes: number;
  gated: boolean;
  params: number | null;
  updated: string | null;
  size: number | null;
  fit: Fit | null;
}

/** A repository's quantizations, and the one the app would download here (`pick`, its first file). */
export interface RepoFiles {
  repo: string;
  engine: Engine;
  gated: boolean;
  pick: string | null;
  quants: { quant: string; file: string; parts: number; size: number; fit: Fit }[];
}

/**
 * Downloads a model (the quantization the main process picks for this computer, or `file`), then starts it.
 * A problem during the download shows through the download state; this returns one that came before it (another
 * download is running) or the start's, or null when all went well or the download was cancelled.
 */
export async function getAndStart(repo: string, file?: string, engine: Engine = "llama"): Promise<{ started: boolean; error: string } | null> {
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  let got: { id: string | null };
  try {
    got = await desktopCall<{ id: string | null }>("local-models:download", { repo, engine, ...(file ? { file } : {}) });
  } catch (e) {
    return { started: false, error: message(e) };
  }
  if (!got.id) return null;
  try {
    await startLocalModel(got.id);
    return null;
  } catch (e) {
    return { started: true, error: message(e) };
  }
}

/**
 * What the desktop app's first run does for **On this computer** (docs/product/desktop.md#first-run): start a model
 * that is already here and fits, or get the best one for this computer (the largest recommended, `top`) and start it, in one
 * click. Null when that can't happen here (no llama-server, a download running, or nothing that fits): the choice then
 * opens Settings → Models instead.
 */
export type FirstRun = { kind: "start"; id: string; name: string } | { kind: "use"; found: string; name: string } | { kind: "get"; repo: string; name: string; size: number };

export function firstRunPick(status: LocalStatus | null): FirstRun | null {
  if (!status?.server || downloadBusy(status.download)) return null;
  // A model here that may not fit isn't started on its own: on a computer short of memory that can stall everything.
  // Nor is one that only speaks, transcribes or decides.
  const chats = status.models.filter((m) => m.offered && m.fit.level !== "too-big");
  const here = chats.find((m) => m.fit.level === "fits") ?? chats[0];
  if (here) return { kind: "start", id: here.id, name: here.name };
  // One another app downloaded: the largest that fits comfortably, with nothing to download.
  const found = status.found.filter((f) => f.chats && f.fit.level === "fits" && (f.engine === "llama" || status.mlx.installed)).sort((a, b) => b.size - a.size)[0];
  if (found) return { kind: "use", found: found.id, name: found.name };
  const top = status.suggestions.find((s) => s.top);
  return top ? { kind: "get", repo: top.repo, name: top.name, size: top.size } : null;
}

/** Why there is no model to pick for this computer; null when there is one, or it isn't known. */
export function firstRunMissing(status: LocalStatus | null): "memory" | "disk" | null {
  if (!status?.server || downloadBusy(status.download) || firstRunPick(status)) return null;
  return status.suggestions.some((s) => s.fit.level === "fits" && s.fit.diskShort) ? "disk" : "memory";
}

/**
 * Runs a first-run pick to its end: "started", "cancelled" (the download was cancelled, from the header), or the
 * error to show. A failed download reports through the download state, so it is read back from there.
 */
export async function runFirstRun(pick: FirstRun): Promise<"started" | "cancelled" | { error: string }> {
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  if (pick.kind !== "get") {
    try {
      await (pick.kind === "use" ? addFoundModel(pick.found) : startLocalModel(pick.id));
      return "started";
    } catch (e) {
      return { error: message(e) };
    }
  }
  const r = await getAndStart(pick.repo);
  if (r) return { error: r.error };
  try {
    const s = await desktopCall<LocalStatus>("local-models:status");
    if (s.download.status === "failed") return { error: s.download.error };
    return s.models.some((m) => m.running?.ready) ? "started" : "cancelled";
  } catch (e) {
    return { error: message(e) };
  }
}

/** Adds a model another app downloaded, where it is, and starts it. */
export async function addFoundModel(found: string): Promise<void> {
  const { id } = await desktopCall<{ id: string }>("local-models:use-found", { id: found });
  await startLocalModel(id);
}

/**
 * The local model the user last started (or downloaded to start). The model picker on screen switches to it once it
 * runs and joins the model list (`takeStartedModel`), so Start never needs a second click to use the model.
 */
let started: string | null = null;

/** Starts a downloaded model and marks it to be picked once it runs; a failed start unmarks it. */
export async function startLocalModel(id: string): Promise<void> {
  started = id;
  try {
    await desktopCall("local-models:start", { id });
  } catch (e) {
    if (started === id) started = null;
    throw e;
  }
}

/** The model list's id for the model `startLocalModel` started, once it's in `models` (then it's unmarked). */
export function takeStartedModel(models: readonly { id: string; provider?: { id: string } }[]): string | null {
  if (!started) return null;
  const conn = localConnectionId(started);
  const m = models.find((x) => x.provider?.id === conn);
  if (!m) return null;
  started = null;
  return m.id;
}

/** The local model a chat's model id names (`ext:<its connection>:<model id>`), or null for any other model. */
export function localModelOf(chatModelId: string): string | null {
  const p = parseExternalId(chatModelId);
  return p && p.connectionId === localConnectionId(p.model) ? p.model : null;
}

/**
 * Whether the chat's chosen model is a local one that was deleted, so the chat picks another. One that is here but not
 * loaded stays chosen: the next message loads it.
 */
export function localGone(status: LocalStatus, chatModelId: string): boolean {
  const id = localModelOf(chatModelId);
  return !!id && !status.models.some((m) => m.id === id);
}

/** The local model to load ahead of the first message: the chosen one, when it is here, offered and not loaded. */
export function localToLoad(status: LocalStatus, chatModelId: string): string | null {
  const m = status.models.find((x) => x.id === localModelOf(chatModelId));
  return m?.offered && !m.running ? m.id : null;
}

/** This device's connections with the local ones matching the models that are here, loaded or not. */
export function withLocalConnections(list: DeviceConnection[], status: Pick<LocalStatus, "models" | "gateway">, platform: string): DeviceConnection[] {
  const { models, gateway } = status;
  const own = new Set(models.map((m) => localConnectionId(m.id)));
  const others = list.filter((c) => !(c.id.startsWith(LOCAL_PREFIX) && c.kind === "custom" && (own.has(c.id) || isLocalLabel(c.label))));
  if (!gateway) return others;
  const local = models
    .filter((m) => m.offered)
    .slice(0, MAX_LOCAL_CONNECTIONS)
    .map(
      (m): DeviceConnection =>
        // As it reads back once saved, so `syncLocalModels` sees a change only when there is one.
        normalizeConnection(
          { id: localConnectionId(m.id), kind: "custom", label: localLabel(platform, m.name), baseUrl: gateway.url, models: [m.id], context: m.context, vision: m.images === "on", key: gateway.key },
          { requireKey: false },
        ),
    );
  return [...others, ...local];
}

const same = (a: DeviceConnection[], b: DeviceConnection[]) => JSON.stringify(a) === JSON.stringify(b);

/** Brings this device's connections in line with the local models. */
export async function syncLocalModels(): Promise<LocalStatus | null> {
  const b = desktopBridge();
  if (!b) return null;
  const status = await desktopCall<LocalStatus>("local-models:status");
  // The chat's wait line says a model is loading only when it is.
  setLocalStates(Object.fromEntries(status.models.map((m) => [localLabel(b.platform, m.name), !!m.running?.ready])));
  setOwnSampling(Object.fromEntries(status.models.flatMap((m) => (m.custom ? [[m.id, m.custom.options]] : []))));
  // Read once the keychain's list is in, so the write below can't replace it with one made from nothing.
  await deviceKeysReady();
  const cur = deviceConnections();
  const next = withLocalConnections(cur, status, b.platform);
  if (!same(cur, next)) setDeviceConnections(next);
  return status;
}

/** Keeps the connections in sync while the page is open; returns the unsubscribe. */
export function watchLocalModels(onStatus?: (s: LocalStatus) => void): () => void {
  if (!desktopBridge()) return () => {};
  const run = () =>
    void syncLocalModels().then(
      (s) => s && onStatus?.(s),
      () => undefined,
    );
  run();
  return onDesktopEvent("local-models:changed", run);
}
