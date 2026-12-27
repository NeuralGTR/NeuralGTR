/**
 * Importing Safetensors weights (docs/product/local-models.md#importing-safetensors-weights): the driver of
 * local-convert-machine.ts, in plain Node so the desktop app and `ngtr models import` run the same code.
 *
 * - The converter is llama.cpp's `convert_hf_to_gguf.py` from the source archive of the build the app bundles
 *   (llama-convert.json), checked against its SHA-256 before it is unpacked; only the converter's own files are kept.
 * - `uv` runs it with that release's requirements file, in a Python `uv` manages. The app doesn't install `uv`: when it
 *   isn't on this computer the import says how to get it.
 * - `llama-quantize` is the bundled one beside llama-server (scripts/fetch-llama.mjs keeps it), else one on PATH.
 * - Everything is made in a folder of its own under `work`, which is deleted at the end, whether the import finished,
 *   failed or was stopped. Only the finished GGUF moves to `outDir`.
 */

import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readSync, closeSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { spawn, type ChildProcess } from "./start.js";
import pin from "../llama-convert.json";
import { onPath } from "./code/editors.js";
import { convertCommand, paramsFromApi, paramsOf, progressOf, quantizeCommand, resultName, sourceFiles, unsupported, type ImportError, type ImportQuant, type SourceFile } from "./local-convert-rules.js";
import type { ImportEvent, ImportStep, Source } from "./local-convert-machine.js";
import { defaultGpu, httpProblem, repoIdOk, resolveUrl, type Hardware } from "./local-rules.js";

export class ImportFailure extends Error {
  readonly error: ImportError;
  constructor(error: ImportError, detail = "") {
    super(detail || error);
    this.error = error;
  }
}

const win = process.platform === "win32";
const exe = (name: string) => (win ? `${name}.exe` : name);

/** `uv` on PATH, or where its installer puts it. */
export function findUv(): string | null {
  return onPath("uv") ?? [path.join(os.homedir(), ".local", "bin", exe("uv")), path.join(os.homedir(), ".cargo", "bin", exe("uv"))].find((p) => existsSync(p)) ?? null;
}

/** `llama-quantize` beside the llama-server in use (the bundled build has both), else one on PATH. */
export function findQuantize(llamaServer: string | null): string | null {
  const beside = llamaServer ? path.join(path.dirname(llamaServer), exe("llama-quantize")) : null;
  return beside && existsSync(beside) ? beside : onPath("llama-quantize");
}

/** This computer, for the fit shown before an import (the app passes its own, which knows the GPU). */
export function thisComputer(dir: string): Hardware {
  const memory = os.totalmem();
  let freeDisk: number | null = null;
  try {
    const s = statfsSync(dir);
    freeDisk = s.bavail * s.bsize;
  } catch {
    // Unknown: the disk check is left to the copy itself.
  }
  return { platform: process.platform, arch: process.arch, memory, cpus: os.cpus().length, gpu: defaultGpu(process.platform, process.arch, memory), freeDisk };
}

const MAX_HEADER = 100 * 1024 * 1024;

/** A Safetensors file's header, read from its start. */
function localHeader(file: string): unknown {
  const fd = openSync(file, "r");
  try {
    const len = Buffer.alloc(8);
    readSync(fd, len, 0, 8, 0);
    const n = Number(len.readBigUInt64LE());
    if (!n || n > MAX_HEADER) return null;
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, 8);
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

const auth = (token: string | undefined): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

async function hfJson(url: string, token: string | undefined, signal: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { headers: auth(token), signal });
  if (!r.ok) {
    const p = httpProblem(r.status);
    throw new ImportFailure(p === "gated" ? "gated" : "source", `HTTP ${r.status}`);
  }
  return r.json();
}

/** A remote Safetensors header, by two range requests. */
async function remoteHeader(url: string, token: string | undefined, signal: AbortSignal): Promise<unknown> {
  const range = async (from: number, to: number) => {
    const r = await fetch(url, { headers: { ...auth(token), range: `bytes=${from}-${to}` }, signal, redirect: "follow" });
    if (!r.ok) throw new ImportFailure("source", `HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  };
  const n = Number((await range(0, 7)).readBigUInt64LE());
  if (!n || n > MAX_HEADER) return null;
  return JSON.parse((await range(8, 8 + n - 1)).toString("utf8"));
}

export interface ReadSource {
  files: SourceFile[];
  params: number;
  /** Bytes to download; 0 for a folder. */
  download: number;
}

/** The source's files and size: a folder on disk, or a Hugging Face repository (`owner/name`). */
export async function readSource(s: Source, o: { origin: string; token?: string; signal: AbortSignal }): Promise<ReadSource> {
  if (!s.remote) {
    let names: string[];
    try {
      names = readdirSync(s.source);
    } catch {
      throw new ImportFailure("source", s.source);
    }
    const all = names.flatMap((n) => {
      try {
        const st = statSync(path.join(s.source, n));
        return st.isFile() ? [{ path: n, size: st.size }] : [];
      } catch {
        return [];
      }
    });
    const picked = sourceFiles(all);
    if ("error" in picked) throw new ImportFailure("source", picked.error);
    const params = picked.files.filter((f) => f.path.endsWith(".safetensors")).reduce((n, f) => n + paramsOf(localHeader(path.join(s.source, f.path))), 0);
    return { files: picked.files, params, download: 0 };
  }
  if (!repoIdOk(s.source)) throw new ImportFailure("source", s.source);
  const tree = (await hfJson(`${o.origin}/api/models/${s.source}/tree/main`, o.token, o.signal)) as unknown;
  const all: SourceFile[] = (Array.isArray(tree) ? tree : []).flatMap((e) => {
    const f = e as { type?: unknown; path?: unknown; size?: unknown; lfs?: { size?: unknown } };
    const size = typeof f.lfs?.size === "number" ? f.lfs.size : typeof f.size === "number" ? f.size : 0;
    return f.type === "file" && typeof f.path === "string" ? [{ path: f.path, size }] : [];
  });
  const picked = sourceFiles(all);
  if ("error" in picked) throw new ImportFailure("source", picked.error);
  let params = paramsFromApi(await hfJson(`${o.origin}/api/models/${s.source}?expand[]=safetensors`, o.token, o.signal).catch(() => null));
  if (!params) {
    for (const f of picked.files.filter((x) => x.path.endsWith(".safetensors"))) params += paramsOf(await remoteHeader(resolveUrl(s.source, f.path, o.origin), o.token, o.signal));
  }
  return { files: picked.files, params, download: picked.files.reduce((n, f) => n + f.size, 0) };
}

const sha256 = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });

/** Runs a program to its end; each line of its output goes to `line`. Rejects with its last lines on failure. */
function run(file: string, args: string[], o: { signal: AbortSignal; line?: (l: string) => void; cwd?: string; env?: Record<string, string> }): Promise<void> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(file, args, { cwd: o.cwd, env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8", ...o.env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      return reject(e);
    }
    const tail: string[] = [];
    let rest = "";
    const read = (d: Buffer) => {
      const parts = (rest + d.toString("utf8")).split(/[\r\n]+/);
      rest = parts.pop() ?? "";
      for (const l of parts) {
        if (!l.trim()) continue;
        tail.push(l);
        if (tail.length > 40) tail.shift();
        o.line?.(l);
      }
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    let killer: NodeJS.Timeout | undefined;
    const stop = () => {
      child.kill();
      killer = setTimeout(() => child.kill("SIGKILL"), 5000);
    };
    o.signal.addEventListener("abort", stop, { once: true });
    child.once("error", (e) => {
      o.signal.removeEventListener("abort", stop);
      reject(e);
    });
    child.once("close", (code) => {
      clearTimeout(killer);
      o.signal.removeEventListener("abort", stop);
      if (o.signal.aborted) return reject(new Error("stopped"));
      if (code === 0) return resolve();
      reject(new Error([...tail, rest].filter(Boolean).slice(-12).join("\n")));
    });
  });
}

/** The pinned converter's files, unpacked once into `work`; a download that doesn't match the pin is refused and deleted. */
async function converter(work: string, signal: AbortSignal): Promise<string> {
  const tree = path.join(work, `llama.cpp-${pin.build}`);
  if (existsSync(path.join(tree, ".checked"))) return tree;
  const tmp = path.join(work, `download-${process.pid}-${Date.now()}`);
  mkdirSync(tmp, { recursive: true });
  try {
    const file = path.join(tmp, "source.tar.gz");
    const r = await fetch(pin.url, { signal, redirect: "follow" });
    if (!r.ok || !r.body) throw new ImportFailure("converter-download", `HTTP ${r.status}`);
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), createWriteStream(file), { signal });
    if ((await sha256(file)) !== pin.sha256) throw new ImportFailure("converter-checksum");
    const top = `llama.cpp-${pin.build}`;
    await run("tar", ["-xzf", file, "-C", tmp, ...pin.paths.map((p) => `${top}/${p}`)], { signal });
    rmSync(tree, { recursive: true, force: true });
    renameSync(path.join(tmp, top), tree);
    writeFileSync(path.join(tree, ".checked"), `${pin.sha256}\n`);
    return tree;
  } catch (e) {
    if (e instanceof ImportFailure || signal.aborted) throw e;
    throw new ImportFailure("converter-download", e instanceof Error ? e.message : String(e));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Downloads the repository's data files into `into`, reporting the share done. */
async function download(s: Source, files: SourceFile[], into: string, o: { origin: string; token?: string; signal: AbortSignal; progress: (v: number) => void }) {
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  let done = 0;
  for (const f of files) {
    const r = await fetch(resolveUrl(s.source, f.path, o.origin), { headers: auth(o.token), signal: o.signal, redirect: "follow" });
    if (!r.ok || !r.body) throw new ImportFailure(httpProblem(r.status) === "gated" ? "gated" : "download", `${f.path}: HTTP ${r.status}`);
    const count = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        done += chunk.length;
        o.progress(Math.min(1, done / total));
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), count, createWriteStream(path.join(into, f.path)), { signal: o.signal });
  }
}

/** A name in `dir` not taken yet: `name`, else `name-2`, `name-3`, ... */
function freeName(dir: string, name: string): string {
  const ext = path.extname(name);
  const base = name.slice(0, -ext.length);
  for (let i = 1; ; i++) {
    const p = path.join(dir, i === 1 ? name : `${base}-${i}${ext}`);
    if (!existsSync(p)) return p;
  }
}

export interface RunImport {
  attempt: number;
  source: Source;
  quant: ImportQuant;
  files: SourceFile[];
  /** Where the converter is kept and each import makes its files (deleted after). */
  work: string;
  outDir: string;
  uv: string | null;
  quantize: string | null;
  origin: string;
  token?: string;
  signal: AbortSignal;
  emit: (e: ImportEvent) => void;
}

/** Runs a checked import to its end; resolves to the finished file, or rejects with an ImportFailure (or when stopped). */
export async function runImport(o: RunImport): Promise<{ file: string; size: number }> {
  if (!o.uv) throw new ImportFailure("no-uv");
  if (o.quant !== "F16" && !o.quantize) throw new ImportFailure("no-quantize");
  mkdirSync(o.work, { recursive: true });
  const job = path.join(o.work, `import-${process.pid}-${o.attempt}-${Date.now()}`);
  mkdirSync(job, { recursive: true });
  const step = (s: ImportStep) => o.emit({ type: "step", attempt: o.attempt, step: s });
  const progress = (v: number) => o.emit({ type: "progress", attempt: o.attempt, value: Math.round(v * 100) / 100 });
  try {
    step("converter");
    const tree = await converter(o.work, o.signal);
    let source = o.source.source;
    if (o.source.remote) {
      step("download");
      source = path.join(job, "source");
      mkdirSync(source);
      await download(o.source, o.files, source, { ...o, progress });
    }
    step("convert");
    const converted = path.join(job, "converted.gguf");
    const c = convertCommand({ uv: o.uv, tree, source, out: converted, quant: o.quant });
    // Offline for Hugging Face: the converter loads tokenizers trusting a repository's code, which transformers would
    // otherwise fetch from the Hub when a config names it. Imports never download Python files.
    await run(c.file, c.args, { signal: o.signal, cwd: job, env: { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" }, line: (l) => { const p = progressOf(l); if (p !== null) progress(p); } }).catch((e: Error) => {
      if (o.signal.aborted) throw e;
      throw new ImportFailure(unsupported(e.message) ? "unsupported" : "convert", e.message);
    });
    let made = converted;
    if (o.quant !== "F16") {
      step("quantize");
      made = path.join(job, "quantized.gguf");
      const q = quantizeCommand({ quantize: o.quantize as string, input: converted, out: made, quant: o.quant });
      await run(q.file, q.args, { signal: o.signal, cwd: job, line: (l) => { const p = progressOf(l); if (p !== null) progress(p); } }).catch((e: Error) => {
        if (o.signal.aborted) throw e;
        throw new ImportFailure("quantize", e.message);
      });
    }
    mkdirSync(o.outDir, { recursive: true });
    const file = freeName(o.outDir, resultName(o.source.source, o.quant));
    // The work folder may be on another disk than the models.
    try {
      renameSync(made, file);
    } catch {
      copyFileSync(made, `${file}.part`);
      renameSync(`${file}.part`, file);
    }
    return { file, size: statSync(file).size };
  } finally {
    rmSync(job, { recursive: true, force: true });
  }
}
