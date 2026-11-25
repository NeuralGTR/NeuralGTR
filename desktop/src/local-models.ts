/**
 * Local models (docs/product/desktop.md#local-models): GGUF files on this Mac, served by llama-server on a
 * loopback port the way scripts/serve/gguf.sh serves them. The page adds a running model to the picker
 * as a local provider connection; nothing leaves the machine.
 *
 * Files come from the user's own disk (picked in the native dialog, used in place) or are downloaded from
 * Hugging Face into `<userData>/models` on the user's request. Weights are never bundled with the app.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { BrowserWindow, app, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";

import { isAppUrl } from "./policy.js";
import { commandEnv } from "./code/rules.js";
import { llamaArgs, modelDownloadAllowed, modelIdFromName } from "./local-rules.js";

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  size: number;
  /** Downloaded into the app's folder (removing it deletes the file); else the user's own file. */
  managed: boolean;
}

interface Running {
  child: ChildProcess;
  port: number;
  ready: boolean;
  log: string;
}

const dir = () => path.join(app.getPath("userData"), "models");
const listFile = () => path.join(app.getPath("userData"), "local-models.json");
const running = new Map<string, Running>();
const downloads = new Map<string, AbortController>();

function load(): LocalModel[] {
  try {
    const list = JSON.parse(readFileSync(listFile(), "utf8")) as LocalModel[];
    return Array.isArray(list) ? list.filter((m) => existsSync(m.path)) : [];
  } catch {
    return [];
  }
}
const save = (list: LocalModel[]) => writeFileSync(listFile(), JSON.stringify(list, null, 2));

/** llama-server: bundled with the app when packaged with it, else the user's own (Homebrew). */
export function llamaServer(): string | null {
  const bundled = path.join(process.resourcesPath ?? "", "bin", process.platform === "win32" ? "llama-server.exe" : "llama-server");
  const candidates = [bundled, "/opt/homebrew/bin/llama-server", "/usr/local/bin/llama-server", "/usr/bin/llama-server"];
  return candidates.find((c) => c && existsSync(c)) ?? null;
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

function status() {
  return {
    server: llamaServer(),
    models: load().map((m) => {
      const r = running.get(m.id);
      return { ...m, running: r ? { port: r.port, ready: r.ready, url: `http://127.0.0.1:${r.port}/v1` } : null };
    }),
    downloading: [...downloads.keys()],
  };
}

const broadcast = () => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("local-models:changed");
};

async function start(m: LocalModel, ctx: number): Promise<void> {
  if (running.has(m.id)) return;
  const bin = llamaServer();
  if (!bin) throw new Error("llama-server isn't installed. Install it with `brew install llama.cpp`, then try again.");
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
  if (running.get(m.id) !== r) throw new Error(`The model stopped while loading: ${r.log.trim().split("\n").slice(-3).join(" ")}`);
  child.kill();
  throw new Error("The model took too long to load.");
}

export function stopLocalModels(): void {
  for (const r of running.values()) r.child.kill();
  for (const c of downloads.values()) c.abort();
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

  handle("local-models:add-file", async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = { title: "Add a GGUF model", buttonLabel: "Add", properties: ["openFile"] as "openFile"[], filters: [{ name: "GGUF models", extensions: ["gguf"] }] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return status();
    const list = load();
    if (!list.some((m) => m.path === file)) {
      list.push({ id: modelIdFromName(path.basename(file), list.map((m) => m.id)), name: path.basename(file, ".gguf"), path: file, size: statSync(file).size, managed: false });
      save(list);
    }
    return status();
  });

  handle("local-models:download", async (_e, a) => {
    const url = String(a.url ?? "").trim();
    if (!modelDownloadAllowed(url)) throw new Error("Paste a Hugging Face link to a .gguf file (https://huggingface.co/.../resolve/main/....gguf).");
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "model.gguf");
    await mkdir(dir(), { recursive: true });
    const dest = path.join(dir(), name);
    if (existsSync(dest)) throw new Error(`${name} is already downloaded.`);
    const key = randomUUID();
    const ctl = new AbortController();
    downloads.set(key, ctl);
    broadcast();
    const part = `${dest}.part`;
    try {
      const res = await fetch(url, { signal: ctl.signal, redirect: "follow" });
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}).`);
      const total = Number(res.headers.get("content-length") ?? 0);
      let done = 0;
      let last = 0;
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
      body.on("data", (c: Buffer) => {
        done += c.length;
        if (Date.now() - last > 500) {
          last = Date.now();
          for (const w of BrowserWindow.getAllWindows()) w.webContents.send("local-models:progress", { name, done, total });
        }
      });
      await pipeline(body, createWriteStream(part));
      await rename(part, dest);
      const list = load();
      list.push({ id: modelIdFromName(name, list.map((m) => m.id)), name: name.replace(/\.gguf$/i, ""), path: dest, size: done, managed: true });
      save(list);
      return status();
    } catch (err) {
      await rm(part, { force: true });
      throw err;
    } finally {
      downloads.delete(key);
      broadcast();
    }
  });

  handle("local-models:cancel-downloads", async () => {
    for (const c of downloads.values()) c.abort();
    return true;
  });

  handle("local-models:start", async (_e, a) => {
    const m = load().find((x) => x.id === a.id);
    if (!m) throw new Error("Unknown model.");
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
    if (m.managed && m.path.startsWith(dir() + path.sep)) await rm(m.path, { force: true });
    save(list.filter((x) => x.id !== m.id));
    return status();
  });
}
