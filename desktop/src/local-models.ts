/**
 * Local models (docs/product/desktop.md#local-models): GGUF files on this computer, served by llama-server on a
 * loopback port the way scripts/serve/gguf.sh serves them. The page adds a running model to the picker
 * as a local provider connection; nothing leaves the machine.
 *
 * Files come from the user's own disk (picked in the native dialog, used in place) or are downloaded from
 * Hugging Face into `<userData>/models` on the user's request. Weights are never bundled with the app.
 *
 * Everything that touches the system or the network is here, in the main process: what this computer has
 * (memory, GPU, free disk), Hugging Face's search and file lists, and downloads. The page sends repository ids and
 * quantization names, never paths or file addresses it made up; the rules are in local-rules.ts.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

import { BrowserWindow, app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";

import { systemLocale, translator } from "./i18n.js";
import { isAppUrl } from "./policy.js";
import { commandEnv } from "./code/rules.js";
import { IDLE, busy, transition, type DownloadEvent, type DownloadState } from "./local-download-machine.js";
import {
  defaultGpu,
  httpProblem,
  fitOf,
  groupQuants,
  llamaArgs,
  modelDownloadAllowed,
  modelIdFromName,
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
  type Hardware,
  type Quant,
} from "./local-rules.js";

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  size: number;
  /** Downloaded into the app's folder (removing it deletes the file); else the user's own file. */
  managed: boolean;
  /** Where it came from, for downloads: the repository and quantization. */
  repo?: string;
  quant?: string;
}

interface Running {
  child: ChildProcess;
  port: number;
  ready: boolean;
  log: string;
}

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
const running = new Map<string, Running>();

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

/** A program on PATH (as winget, Scoop or a package manager installs it). */
function onPath(name: string): string | null {
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) {
    const p = d && path.join(d, name);
    if (p && path.isAbsolute(p) && existsSync(p)) return p;
  }
  return null;
}

/**
 * llama-server: the one bundled with the app (resources/llama, docs/product/desktop.md#the-bundled-llama-server; from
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
  return { platform: process.platform, arch: process.arch, memory: os.totalmem(), cpus: os.cpus().length, gpu: await probeGpu(), freeDisk };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (a && typeof a === "object" ? resolve(a.port) : reject(new Error("no port"))));
    });
  });
}

async function status() {
  const hw = await hardware();
  const list = load();
  return {
    server: llamaServer(),
    hardware: hw,
    models: list.map((m) => {
      const r = running.get(m.id);
      return { ...m, fit: fitOf(m.size, { ...hw, freeDisk: null }), running: r ? { port: r.port, ready: r.ready, url: `http://127.0.0.1:${r.port}/v1` } : null };
    }),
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

async function search(query: string) {
  const hw = await hardware();
  const results = parseSearch(await hfJson(searchUrl(query)));
  return results.map((r) => {
    const size = r.params ? estimateSize(r.params) : null;
    return { ...r, size, fit: size ? fitOf(size, hw) : null };
  });
}

async function quantsOf(repo: string): Promise<{ quants: Quant[]; gated: boolean }> {
  const [tree, info] = await Promise.all([
    hfJson(`https://huggingface.co/api/models/${repo}/tree/main?recursive=true`),
    hfJson(`https://huggingface.co/api/models/${repo}?expand[]=gated`).catch(() => null),
  ]);
  const gated = !!info && typeof info === "object" && [true, "auto", "manual"].includes((info as { gated?: unknown }).gated as never);
  return { quants: groupQuants(parseTree(tree)), gated };
}

async function files(repo: string) {
  const hw = await hardware();
  const { quants, gated } = await quantsOf(repo);
  const pick = pickQuant(quants, hw);
  return {
    repo,
    gated,
    pick: pick ? pick.files[0].path : null,
    quants: quants.map((q) => ({ quant: q.quant, file: q.files[0].path, parts: q.files.length, size: q.size, fit: fitOf(q.size, hw) })),
  };
}

/** Downloads the files of one quantization into the models folder, part after part; returns the first part's path. */
async function fetchFiles(id: number, parts: { url: string; name: string; size: number }[], signal: AbortSignal): Promise<string> {
  await mkdir(dir(), { recursive: true });
  let done = 0;
  for (const p of parts) {
    const dest = path.join(dir(), p.name);
    if (path.dirname(dest) !== dir()) throw new Error(t("badLink"));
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
  return path.join(dir(), parts[0].name);
}

/**
 * One download, from a repository (the quantization `pickQuant` chooses, or the one asked for) or a pasted link.
 * Returns the new model's id, or null when it was cancelled or failed (the download state says which). Throws only
 * before it starts (a bad link, another download running). A model that may not fit downloads anyway: the page warned.
 */
async function startDownload(a: Record<string, unknown>): Promise<string | null> {
  const id = nextDownload++;
  const repo = a.repo;
  const url = typeof a.url === "string" ? a.url.trim() : "";
  if (!repoIdOk(repo) && !modelDownloadAllowed(url)) throw new Error(t("badLink"));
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
    if (repoIdOk(repo)) {
      const { quants } = await quantsOf(repo);
      const hw = await hardware();
      const q = typeof a.file === "string" ? quants.find((x) => x.files[0].path === a.file) : pickQuant(quants, hw);
      if (!q) throw new Error(quants.length ? t("fileGone") : t("noFiles"));
      quant = q.quant;
      parts = q.files.map((f) => ({ url: resolveUrl(repo, f.path), name: path.basename(f.path), size: f.size }));
      if (hw.freeDisk !== null && hw.freeDisk < q.size + 1e9) throw new Error(t("noDisk", { need: Math.ceil(q.size / 1e9), free: Math.floor(hw.freeDisk / 1e9) }));
    } else {
      const head = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (head && !head.ok) throw httpError(head.status);
      parts = [{ url, name: label, size: Number(head?.headers.get("content-length") ?? 0) }];
    }
    const first = path.join(dir(), parts[0].name);
    if (load().some((m) => m.path === first)) throw new Error(t("exists", { name: parts[0].name }));
    const total = parts.reduce((n, p) => n + p.size, 0);
    dispatch({ type: "resolved", id, label, quant, total });
    const file = await fetchFiles(id, parts, ctl.signal);
    const list = load();
    const modelId = modelIdFromName(path.basename(file), list.map((m) => m.id));
    list.push({
      id: modelId,
      name: path.basename(file, ".gguf").replace(/-0*1-of-\d+$/i, ""),
      path: file,
      size: total || statSync(file).size,
      managed: true,
      ...(repoIdOk(repo) ? { repo, quant: quant ?? undefined } : {}),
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

async function start(m: LocalModel, ctx: number): Promise<void> {
  if (running.has(m.id)) return;
  const bin = llamaServer();
  if (!bin) throw new Error(t("noServer"));
  const port = await freePort();
  const child = spawn(bin, llamaArgs({ model: m.path, port, alias: m.id, ctx }), { env: commandEnv(process.env, path.dirname(m.path)), stdio: ["ignore", "pipe", "pipe"] });
  const r: Running = { child, port, ready: false, log: "" };
  running.set(m.id, r);
  const onLog = (d: Buffer) => {
    r.log = (r.log + d.toString()).slice(-8000);
  };
  child.stdout?.on("data", onLog);
  child.stderr?.on("data", onLog);
  child.on("exit", () => {
    running.delete(m.id);
    broadcast();
  });
  // Ready when /health answers 200 (the model is loaded).
  const until = Date.now() + 180_000;
  while (Date.now() < until && running.get(m.id) === r) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) {
        r.ready = true;
        broadcast();
        return;
      }
    } catch {
      // still loading
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  if (running.get(m.id) !== r) throw new Error(t("stopped", { log: r.log.trim().split("\n").slice(-3).join(" ") }));
  child.kill();
  throw new Error(t("slow"));
}

export function stopLocalModels(): void {
  for (const r of running.values()) r.child.kill();
  downloadAbort?.abort();
}

export function installLocalModels(): void {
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
    return search(q);
  });

  handle("local-models:files", async (_e, a) => {
    if (!repoIdOk(a.repo)) throw new Error(t("unknown"));
    return files(a.repo);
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

  handle("local-models:download", async (_e, a) => {
    const id = await startDownload(a);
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

  handle("local-models:start", async (_e, a) => {
    const m = load().find((x) => x.id === a.id);
    if (!m) throw new Error(t("unknown"));
    const ctx = Math.min(Math.max(Number(a.ctx) || 32_768, 2048), 131_072);
    broadcast();
    await start(m, ctx);
    return status();
  });

  handle("local-models:stop", async (_e, a) => {
    running.get(String(a.id))?.child.kill();
    running.delete(String(a.id));
    return status();
  });

  handle("local-models:remove", async (_e, a) => {
    const list = load();
    const m = list.find((x) => x.id === a.id);
    if (!m) return status();
    running.get(m.id)?.child.kill();
    if (m.managed && m.path.startsWith(dir() + path.sep)) {
      // A split model's other parts sit beside the first one.
      const split = /^(.*)-0*1-of-(\d+)\.gguf$/i.exec(path.basename(m.path));
      const parts = split ? Array.from({ length: Number(split[2]) }, (_, i) => path.join(dir(), `${split[1]}-${String(i + 1).padStart(5, "0")}-of-${split[2]}.gguf`)) : [m.path];
      for (const p of parts) await rm(p, { force: true });
    }
    save(list.filter((x) => x.id !== m.id));
    return status();
  });
}
