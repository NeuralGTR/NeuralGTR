"use client";

import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { deviceKeysReady } from "@/lib/desktop/device-keys";
import { deviceConnections, setDeviceConnections } from "@/lib/models/device-providers";
import { isLocalLabel, localLabel } from "@/lib/models/local-label";
import { parseExternalId, type DeviceConnection } from "@/lib/models/providers";

/**
 * Local models in NeuralGTR Desktop (docs/product/desktop.md#local-models): GGUF files that llama-server runs
 * on this computer, on loopback. A running model shows up in the picker as one of this device's own
 * connections ("This Mac: name"), so chats and Code use it like any other provider and nothing leaves
 * the computer. The connection is added when the model starts and removed when it stops.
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
  fit: Fit;
  running: { port: number; ready: boolean; url: string } | null;
}

/** A curated model for this computer, with the size `pickQuant` chose (desktop/src/local-rules.ts `suggestions`). */
export interface Suggestion {
  repo: string;
  name: string;
  quant: string;
  size: number;
  fit: Fit;
  recommended: boolean;
  top: boolean;
}

/** The main process's download (desktop/src/local-download-machine.ts), shown as it is. */
export type DownloadState =
  | { status: "idle" }
  | { status: "preparing"; id: number; label: string }
  | { status: "downloading"; id: number; label: string; quant: string | null; done: number; total: number }
  | { status: "failed"; id: number; label: string; error: string };

export const downloadBusy = (d: DownloadState) => d.status === "preparing" || d.status === "downloading";
/** 0 to 1, or null while the size isn't known yet. */
export const downloadShare = (d: DownloadState) => (d.status === "downloading" && d.total > 0 ? Math.min(1, d.done / d.total) : null);

export interface LocalStatus {
  /** llama-server's path, or null when it isn't installed. */
  server: string | null;
  hardware: Hardware;
  models: LocalModel[];
  suggestions: Suggestion[];
  download: DownloadState;
}

/** One Hugging Face search result, with a size estimate at Q4_K_M from its parameters (null when unknown). */
export interface SearchResult {
  repo: string;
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
  gated: boolean;
  pick: string | null;
  quants: { quant: string; file: string; parts: number; size: number; fit: Fit }[];
}

/**
 * Downloads a model (the quantization the main process picks for this computer, or `file`), then starts it.
 * A problem during the download shows through the download state; this returns one that came before it (another
 * download is running) or the start's, or null when all went well or the download was cancelled.
 */
export async function getAndStart(repo: string, file?: string): Promise<{ started: boolean; error: string } | null> {
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  let got: { id: string | null };
  try {
    got = await desktopCall<{ id: string | null }>("local-models:download", file ? { repo, file } : { repo });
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
export type FirstRun = { kind: "start"; id: string; name: string } | { kind: "get"; repo: string; name: string; size: number };

export function firstRunPick(status: LocalStatus | null): FirstRun | null {
  if (!status?.server || downloadBusy(status.download)) return null;
  // A model here that may not fit isn't started on its own: on a computer short of memory that can stall everything.
  const here = status.models.find((m) => m.fit.level !== "too-big");
  if (here) return { kind: "start", id: here.id, name: here.name };
  const top = status.suggestions.find((s) => s.top);
  return top ? { kind: "get", repo: top.repo, name: top.name, size: top.size } : null;
}

/**
 * Runs a first-run pick to its end: "started", "cancelled" (the download was cancelled, from the header), or the
 * error to show. A failed download reports through the download state, so it is read back from there.
 */
export async function runFirstRun(pick: FirstRun): Promise<"started" | "cancelled" | { error: string }> {
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  if (pick.kind === "start") {
    try {
      await startLocalModel(pick.id);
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

export const LOCAL_PREFIX = "local";

/** The local model a chat's model id names (`ext:<its connection>:<model id>`), or null for any other model. */
export function localModelOf(chatModelId: string): string | null {
  const p = parseExternalId(chatModelId);
  return p && p.connectionId === localConnectionId(p.model) ? p.model : null;
}

/**
 * What the chat's chosen model needs in the desktop app (docs/product/desktop.md#local-models): a local model that is
 * downloaded but not running is started again (`start`), since the chat would otherwise go to another model, perhaps
 * one with other rules, without the user knowing. One that was deleted is `gone`, and the chat picks another.
 */
export function chosenLocal(status: LocalStatus, chatModelId: string): { action: "start"; id: string } | { action: "gone" } | null {
  const id = localModelOf(chatModelId);
  if (!id) return null;
  const m = status.models.find((x) => x.id === id);
  if (!m) return { action: "gone" };
  return m.running ? null : { action: "start", id };
}

/** A stable connection id for a local model (providers.ts wants 6-20 lowercase letters and digits). */
export function localConnectionId(modelId: string): string {
  let h = 2166136261;
  for (const ch of modelId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${LOCAL_PREFIX}${h.toString(36)}`;
}


/** This device's connections with the local ones matching what is running now. */
export function withLocalConnections(list: DeviceConnection[], models: LocalModel[], platform: string): DeviceConnection[] {
  const own = new Set(models.map((m) => localConnectionId(m.id)));
  const others = list.filter((c) => !(c.id.startsWith(LOCAL_PREFIX) && c.kind === "custom" && (own.has(c.id) || isLocalLabel(c.label))));
  const local: DeviceConnection[] = models
    .filter((m) => m.running?.ready)
    .map((m) => ({
      id: localConnectionId(m.id),
      kind: "custom",
      label: localLabel(platform, m.name),
      baseUrl: m.running!.url,
      models: [m.id],
      key: "",
    }));
  return [...others, ...local];
}

const same = (a: DeviceConnection[], b: DeviceConnection[]) => JSON.stringify(a) === JSON.stringify(b);

/** Brings this device's connections in line with the running local models. */
export async function syncLocalModels(): Promise<LocalStatus | null> {
  const b = desktopBridge();
  if (!b) return null;
  const status = await desktopCall<LocalStatus>("local-models:status");
  // Read once the keychain's list is in, so the write below can't replace it with one made from nothing.
  await deviceKeysReady();
  const cur = deviceConnections();
  const next = withLocalConnections(cur, status.models, b.platform);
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
