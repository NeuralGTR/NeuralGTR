/**
 * Pure rules for local models (local-models.ts), unit tested in local-rules.test.ts. docs/product/local-models.md
 *
 * - which Hugging Face addresses, repositories and files the app downloads;
 * - how much memory a model needs with its context, and whether this computer has it (`fitOf`): recommended, tight or too
 *   big. Too big is a warning, never a block: the user may download any model;
 * - the context a model runs with here (`contextFor`) and llama-server's arguments (`llamaArgs`);
 * - which quantization to download for this computer (`pickQuant`);
 * - Hugging Face's search and file-list answers, checked where they enter.
 */

import { BUNDLED_CATALOG, repoIdOk, type Catalog, type Score } from "@/lib/models/local-catalog";
import type { LocalJob, SearchJob } from "@/lib/models/local-jobs";
import type { CacheLayer, GgufInfo } from "./gguf.js";

const GB = 1e9;

/** Downloads come only from Hugging Face over HTTPS, and only .gguf files. With `origin` set
 * (a validated HF_ENDPOINT mirror), that mirror's host is also accepted. */
export function modelDownloadAllowed(url: string, origin?: string): boolean {
  try {
    const u = new URL(url);
    const hosts = ["huggingface.co", "hf.co"];
    if (origin) {
      try { hosts.push(new URL(origin).hostname); } catch { /* ignore a bad origin */ }
    }
    return u.protocol === "https:" && hosts.includes(u.hostname) && /\.gguf$/i.test(u.pathname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** A valid HF_ENDPOINT value: an https origin with nothing after it, or null when unset or invalid. */
export function hfOrigin(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (!u.hostname) return null;
  if (u.username || u.password) return null;
  if (u.search || u.hash) return null;
  if (u.pathname !== "/") return null;
  return u.origin;
}

/** A Hugging Face repository id, `owner/name`. */
export { repoIdOk };

/** A file inside a repository: a relative .gguf path, no `..`, nothing absolute. */
export function repoPathOk(p: unknown): p is string {
  return typeof p === "string" && p.length <= 300 && /\.gguf$/i.test(p) && !p.startsWith("/") && !p.includes("\\") && p.split("/").every((s) => s && s !== "." && s !== "..");
}

/** Where a repository's file downloads from (Hugging Face redirects it to its file store). */
export const resolveUrl = (repo: string, file: string, origin = "https://huggingface.co") => `${origin}/${repo}/resolve/main/${file.split("/").map(encodeURIComponent).join("/")}`;

/** A short id for the picker, from the file name, unique among `taken`. */
export function modelIdFromName(file: string, taken: string[]): string {
  const base =
    file
      .replace(/\.gguf$/i, "")
      .replace(/-0*1-of-\d+$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "model";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** The most tokens a decision model reads in one batch, the longest text some of them can judge: more takes gigabytes of working memory. */
const MAX_BATCH = 8192;

/**
 * llama-server's arguments: loopback only, the model's own chat template, the context cache at q8_0 (half the memory of
 * f16 at no measurable cost). How many layers go on the GPU is left to llama.cpp (`--fit`, on by default), which fills
 * the GPU's free memory and keeps the rest, a mixture of experts' experts first, on the CPU.
 *
 * `fast` turns on speculative decoding (docs/product/local-models.md#faster-replies): text that repeats what is in the
 * context is drafted from it (`ngram-mod`, which costs nothing when there is no match), and a model with its own
 * prediction layers, in the file (`mtp`) or beside it (`draft`), drafts the rest.
 *
 * `encoder` is the model's second file, which lets it read images, hear or speak (docs/product/local-models.md#images). `only`
 * is the one job of a model that doesn't chat: embeddings and decisions read each input in one batch, and none of them
 * has text to write ahead.
 */
export function llamaArgs(o: { model: string; port: number; alias: string; ctx: number; fast: boolean; mtp: boolean; draft: string | null; encoder?: string | null; adapter?: string | null; only?: LocalJob | null; kept?: string }): string[] {
  const common = ["-m", o.model, "--host", "127.0.0.1", "--port", String(o.port), "--alias", o.alias, "-c", String(o.ctx)];
  const encoder = o.encoder ? ["--mmproj", o.encoder] : [];
  if (o.only === "embed") return [...common, "--embeddings", "-b", String(o.ctx), "-ub", String(o.ctx)];
  const batch = String(Math.min(o.ctx, MAX_BATCH));
  if (o.only === "decide") return [...common, "--jinja", "-b", batch, "-ub", batch, ...encoder];
  if (o.only) return [...common, "--jinja", ...encoder];
  const predicts = o.mtp || !!o.draft;
  return [
    ...common,
    ...["--jinja", "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "--reasoning-format", "deepseek"],
    ...(o.fast ? ["--spec-type", predicts ? "draft-mtp,ngram-mod" : "ngram-mod"] : []),
    ...(o.fast && predicts ? ["--spec-draft-n-max", "3"] : []),
    ...(o.fast && o.draft ? ["-md", o.draft] : []),
    ...encoder,
    ...(o.kept ? ["--slot-save-path", o.kept] : []),
    // The option takes a list: quotes keep a comma in the path from splitting it.
    ...(o.adapter ? ["--lora", o.adapter.includes(",") ? `"${o.adapter}"` : o.adapter] : []),
  ];
}

/**
 * On a Mac, llama.cpp lets go of the GPU's hold on a model's memory after 3 minutes without a message, and macOS may then
 * move it out: the next message waits for it to come back although the model is "on". Held for as long as the model stays
 * loaded instead (`idleMinutes`, 0 = until it is unloaded). Other GPUs ignore the variable.
 */
export const residentEnv = (idleMinutes: number): Record<string, string> => ({ GGML_METAL_RESIDENCY_KEEP_ALIVE_S: String((idleMinutes || 24 * 60) * 60) });

// ---- This computer ----

export interface Hardware {
  platform: string;
  arch: string;
  /** Total memory (RAM, or unified memory on Apple silicon), bytes. */
  memory: number;
  cpus: number;
  /** The GPU llama.cpp runs layers on. `unified`: it shares `memory` (Apple silicon), so `vram` is not extra. */
  gpu: { name: string; vram: number; unified: boolean } | null;
  /** Free space where models are saved, bytes (null when it couldn't be read). */
  freeDisk: number | null;
}

/** NVIDIA's `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` lines: the GPU with the most memory. */
export function parseNvidiaSmi(out: string): Hardware["gpu"] {
  let best: Hardware["gpu"] = null;
  for (const line of out.split(/\r?\n/)) {
    const m = /^(.+?),\s*(\d+)\s*$/.exec(line.trim());
    if (!m) continue;
    const vram = Number(m[2]) * 1024 * 1024;
    if (!best || vram > best.vram) best = { name: m[1].trim(), vram, unified: false };
  }
  return best;
}

/** Below this a graphics card's own memory is a part of the computer's that a built-in one keeps, or too little for any model. */
const LEAST_VRAM = 3 * GB;

/** A graphics card by its own memory; null for one that is better judged as a computer without. */
export const cardOf = (name: string, vram: number): Hardware["gpu"] => (vram >= LEAST_VRAM ? { name, vram, unified: false } : null);

/** Windows's graphics cards as `name|bytes` per line (`WINDOWS_CARDS`): the one with the most memory of its own. */
export function parseWindowsCards(out: string): Hardware["gpu"] {
  const cards = out.split(/\r?\n/).flatMap((line) => {
    const m = /^(.+)\|(\d+)$/.exec(line.trim());
    return m ? [{ name: m[1].trim(), vram: Number(m[2]) }] : [];
  });
  const most = cards.sort((a, b) => b.vram - a.vram)[0];
  return most ? cardOf(most.name, most.vram) : null;
}

/** Asks Windows for them: a driver writes its card's memory into the registry, where cards taken out stay too. */
export const WINDOWS_CARDS =
  "$here = (Get-CimInstance Win32_VideoController).Name; Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | Where-Object { $here -contains $_.DriverDesc } | ForEach-Object { $_.DriverDesc + '|' + $_.'HardwareInformation.qwMemorySize' }";

/** The GPU when the system says nothing better: Apple silicon shares its memory with the GPU. */
export function defaultGpu(platform: string, arch: string, memory: number): Hardware["gpu"] {
  return platform === "darwin" && arch === "arm64" ? { name: "Apple GPU", vram: memory, unified: true } : null;
}

export type FitLevel = "fits" | "tight" | "too-big";

export interface Fit {
  level: FitLevel;
  /** Estimated memory to run it (weights, context and working buffers), bytes. */
  need: number;
  /** What it is measured against: the GPU's memory, or this computer's memory when it runs on the CPU or Apple silicon. */
  memory: number;
  /** Runs on the GPU with all layers there. */
  gpu: boolean;
  /** Not enough free disk to download it (with 1 GB to spare). */
  diskShort: boolean;
}

/** Working buffers on top of the weights and the context cache (measured 0.8 GB with Qwen3.5 4B at 32K). */
const BUFFERS = 0.8 * GB;
/** The context a model is judged with: enough for a chat with sources, or a small Code task. */
const JUDGED_CONTEXT = 16_384;
/** Bytes one value of the context cache takes at q8_0 (`llamaArgs`). */
const Q8_BYTES = 34 / 32;

/** The context cache's size at `ctx` tokens, bytes. */
export function cacheSize(layers: CacheLayer[], ctx: number, bytesPerValue = Q8_BYTES): number {
  return Math.round(layers.reduce((n, l) => n + l.values * Math.min(ctx, l.window ?? ctx), 0) * bytesPerValue);
}

/** What a model is known to need: its weights, and its context cache when its header could be read. */
export interface Weight {
  /** The weights' size on disk, a draft model's included, bytes. */
  size: number;
  /** The layers with a context cache and the context the model was trained for; null before it's downloaded. */
  info?: Pick<GgufInfo, "cache" | "trained"> | null;
  /** Bytes a cached value takes: q8_0 unless the engine keeps it whole (MLX). */
  bytesPerValue?: number;
}

/** Memory to run a model with `ctx` tokens of context, bytes. Without its header, about what a usual model's cache adds. */
export function needFor(w: Weight, ctx = JUDGED_CONTEXT): number {
  if (!w.info?.cache.length) return Math.round(w.size * 1.1 + 1.5 * GB);
  return Math.round(w.size + BUFFERS + cacheSize(w.info.cache, Math.min(ctx, w.info.trained ?? ctx), w.bytesPerValue));
}

/**
 * The memory a model may take and still leave the computer usable:
 * - Apple silicon: macOS lets the GPU use about two thirds of memory; 60% of it (70% above 36 GB) leaves room for the
 *   system and other apps;
 * - a separate GPU: 90% of its memory;
 * - CPU only: 60% of memory.
 */
export function memoryBudget(hw: Hardware): number {
  if (hw.gpu?.unified) return hw.memory * (hw.memory > 36 * GB ? 0.7 : 0.6);
  return hw.gpu ? hw.gpu.vram * 0.9 : hw.memory * 0.6;
}

/**
 * Whether a model fits this computer. Within the budget it fits. Past it, it is tight while it still runs: up to 85% of
 * memory on Apple silicon, spilling from a separate GPU into memory, up to 80% of memory on the CPU. Above that it is too big.
 */
export function fitOf(w: Weight, hw: Hardware): Fit {
  const need = needFor(w);
  const diskShort = hw.freeDisk !== null && hw.freeDisk < w.size + GB;
  const fit = (level: FitLevel, memory: number, gpu: boolean): Fit => ({ level, need, memory, gpu, diskShort });
  const budget = memoryBudget(hw);
  if (hw.gpu?.unified) return fit(need <= budget ? "fits" : need <= hw.memory * 0.85 ? "tight" : "too-big", hw.memory, true);
  if (hw.gpu) {
    if (need <= budget) return fit("fits", hw.gpu.vram, true);
    return fit(need <= budget + hw.memory * 0.6 ? "tight" : "too-big", hw.memory, false);
  }
  return fit(need <= budget ? "fits" : need <= hw.memory * 0.8 ? "tight" : "too-big", hw.memory, false);
}

/** The context sizes a model is started with, largest first. 128K only on a computer with plenty of memory. */
const CONTEXTS = [131_072, 98_304, 65_536, 49_152, 32_768, 24_576, 16_384, 12_288];
/** The smallest: below it a chat with tools hardly fits. */
const MIN_CONTEXT = 8192;
/** What a model gets when its header couldn't be read. */
const DEFAULT_CONTEXT = 32_768;

/**
 * The context a model runs with on this computer, tokens: the largest size whose cache still fits the memory budget, up
 * to what the model was trained for and 64K (128K when there is plenty of memory). One past the budget gets the size it
 * was judged with while it still runs, and the smallest when it is too big anyway, so the context doesn't make it worse.
 */
export function contextFor(w: Weight, hw: Hardware): number {
  const trained = w.info?.trained ?? DEFAULT_CONTEXT;
  if (!w.info?.cache.length) return Math.min(trained, DEFAULT_CONTEXT);
  const budget = memoryBudget(hw);
  const most = budget > 24 * GB ? 131_072 : 65_536;
  const size = CONTEXTS.find((c) => c <= most && c <= trained && needFor(w, c) <= budget);
  return size ?? Math.min(trained, fitOf(w, hw).level === "too-big" ? MIN_CONTEXT : JUDGED_CONTEXT);
}

/** The context sizes Settings offers instead of the automatic one (docs/product/local-models.md#context-and-memory); 0 is automatic. */
export const CONTEXT_CHOICES = [0, 8192, 16_384, 32_768, 65_536, 131_072, 262_144];

/**
 * The context a model runs with when the user chose one in Settings: that size, never more than the model was trained
 * for (past that its positions mean nothing). It may need more memory than the automatic one; the gateway counts what it
 * needs when it makes room, and a model too big for it says so when it loads. 0 is the automatic choice (`contextFor`).
 */
export function chosenContext(w: Weight, hw: Hardware, chosen: number): number {
  if (!chosen) return contextFor(w, hw);
  return Math.min(chosen, w.info?.trained ?? chosen);
}

// ---- Quantizations ----

/** Approximate bits per weight of llama.cpp's quantizations, for estimates and for ranking quality. */
const BITS: Record<string, number> = {
  IQ1_S: 1.6,
  IQ1_M: 1.8,
  IQ2_XXS: 2.1,
  IQ2_XS: 2.3,
  IQ2_S: 2.5,
  IQ2_M: 2.7,
  Q2_K: 3.0,
  Q2_K_L: 3.2,
  IQ3_XXS: 3.1,
  IQ3_XS: 3.3,
  IQ3_S: 3.4,
  IQ3_M: 3.7,
  Q3_K_S: 3.5,
  Q3_K_M: 3.9,
  Q3_K_L: 4.3,
  Q3_K_XL: 4.4,
  IQ4_XS: 4.25,
  IQ4_NL: 4.5,
  Q4_0: 4.55,
  Q4_1: 5.0,
  Q4_K_S: 4.6,
  Q4_K_M: 4.85,
  Q4_K_L: 5.0,
  Q4_K_XL: 5.0,
  MXFP4: 4.25,
  MXFP4_MOE: 4.25,
  Q5_0: 5.5,
  Q5_1: 6.0,
  Q5_K_S: 5.5,
  Q5_K_M: 5.7,
  Q5_K_L: 5.8,
  Q5_K_XL: 5.9,
  Q6_K: 6.6,
  Q6_K_L: 6.7,
  Q6_K_XL: 6.8,
  Q8_0: 8.5,
  Q8_K_XL: 9.0,
  F16: 16,
  BF16: 16,
  F32: 32,
};

/** The quantization in a GGUF's path (`Qwen3-4B-Q4_K_M.gguf`, `Q4_K_M/model-00001-of-00002.gguf`), upper case, or null. */
export function quantOf(file: string): string | null {
  const m = /(?:^|[-_./])(I?Q\d(?:_[0-9A-Z]+)*|MXFP4(?:_MOE)?|BF16|F16|F32)(?=[-_./]|$)/i.exec(file.replace(/\.gguf$/i, ""));
  return m ? m[1].toUpperCase() : null;
}

/** Bits per weight of a quantization; an unknown `Qn_*` counts as about n + 0.8. */
export function bitsOf(quant: string): number {
  if (BITS[quant] !== undefined) return BITS[quant];
  const n = /^I?Q(\d)/.exec(quant);
  return n ? Number(n[1]) + 0.8 : 4.85;
}

/** One downloadable quantization of a repository: one file or the parts of a split one, in order. */
export interface Quant {
  quant: string;
  files: { path: string; size: number }[];
  size: number;
}

const SPLIT = /-(\d{5})-of-(\d{5})\.gguf$/i;

/**
 * A vision projector, an importance matrix or a draft model, not a model llama-server can run on its own. Repositories
 * name the first two `mmproj-M-F16.gguf` or `M.mmproj-Q8_0.gguf`, so the word can be anywhere in the file's name; a
 * draft model's name starts with its kind (`mtp-M-Q8_0.gguf`, `eagle3-…`, `dflash-…`, `dspark-…`).
 */
export const notAModel = (file: string) => /mmproj|imatrix|^(?:mtp|eagle3|dflash|dspark)-/i.test(file.split("/").pop() ?? file);

/** The model's own prediction layers as a separate file, to draft with (`llamaArgs`): Q8_0, else the smallest; null when the repository has none. */
export function draftFile(files: { path: string; size: number }[]): { path: string; size: number } | null {
  const drafts = files.filter((f) => repoPathOk(f.path) && /^mtp-/i.test(f.path.split("/").pop()!)).sort((a, b) => a.size - b.size);
  return drafts.find((f) => quantOf(f.path) === "Q8_0") ?? drafts[0] ?? null;
}

/** Image encoders lose more to quantization than the text model does, so the whole ones come first. */
const ENCODER_PREFERRED = ["F16", "BF16", "Q8_0"];

/**
 * The image encoder (vision projector) that goes with a repository's model file: one in the model's own folder when there
 * is one there, F16 first, else the smallest; null when the repository has none, so the model reads text only.
 */
export function encoderFile(files: { path: string; size: number }[], model?: string): { path: string; size: number } | null {
  const folder = (p: string) => p.split("/").slice(0, -1).join("/");
  const all = files.filter((f) => repoPathOk(f.path) && /mmproj/i.test(f.path.split("/").pop()!) && !/imatrix/i.test(f.path)).sort((a, b) => a.size - b.size);
  const near = model === undefined ? [] : all.filter((f) => folder(f.path) === folder(model));
  const from = near.length ? near : all;
  return ENCODER_PREFERRED.map((q) => from.find((f) => quantOf(f.path) === q)).find(Boolean) ?? from[0] ?? null;
}

/** What a downloaded image encoder is saved as: most repositories call theirs `mmproj-F16.gguf`, so the repository is in the name. */
export const encoderFileName = (repo: string, file: string) => `${repo.replace("/", "--")}.mmproj-${quantOf(file) ?? "model"}.gguf`;

/** A repository's .gguf files as quantizations (split files joined, the files that aren't models left out), smallest first. */
export function groupQuants(files: { path: string; size: number }[]): Quant[] {
  const groups = new Map<string, Quant>();
  for (const f of files) {
    if (!repoPathOk(f.path) || notAModel(f.path)) continue;
    const quant = quantOf(f.path);
    if (!quant) continue;
    const split = SPLIT.exec(f.path);
    const key = split ? f.path.replace(SPLIT, "") : f.path;
    const g = groups.get(key) ?? { quant, files: [], size: 0 };
    g.files.push(f);
    g.size += f.size;
    groups.set(key, g);
  }
  const whole = [...groups.values()].filter((g) => {
    const split = SPLIT.exec(g.files[0].path);
    return !split || g.files.length === Number(split[2]);
  });
  for (const g of whole) g.files.sort((a, b) => a.path.localeCompare(b.path));
  // Two files of one quantization (e.g. a plain and an "UD-" one): keep both, labelled apart by their file.
  return whole.sort((a, b) => a.size - b.size);
}

/**
 * The most a model may read of itself for each word on a computer without a graphics card, GB. Ordinary memory gives
 * some 40 GB a second, so this is about ten words a second; past it a model that thinks first keeps people waiting.
 */
const READS_WITHOUT_GPU = 4;

/** The default sizes, best first: above Q4_K_M only when there is plenty of room, since it is the usual sweet spot. */
const PREFERRED = ["Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M"];

/**
 * The quantization to download for this computer:
 * 1. Q4_K_M, or a better one of Q5_K_M / Q6_K / Q8_0 that needs at most half of what fits (small models lose the most
 *    to quantization, and have the room) and isn't slow without a graphics card;
 * 2. else the best quantization that fits;
 * 3. else the smallest (the page shows it as too big, and the user may still get it).
 * Full-precision files (F16, BF16, F32) only when there is nothing else, and sizes the disk has no room for never
 * while another has. Where nothing fits on a graphics card, the memory beside it decides.
 */
export function pickQuant(quants: Quant[], hw: Hardware): Quant | null {
  if (!quants.length) return null;
  const quantized = quants.filter((q) => !/^B?F\d/.test(q.quant));
  const kept = quantized.length ? quantized : quants;
  const stored = kept.filter((q) => !fitOf(q, hw).diskShort);
  const pool = stored.length ? stored : kept;
  const fits = pool.filter((q) => fitOf(q, hw).level === "fits");
  if (!fits.length && hw.gpu && !hw.gpu.unified) return pickQuant(quants, { ...hw, gpu: null });
  const base = fits.find((q) => q.quant === "Q4_K_M");
  if (base) {
    const roomy = (q: Quant) => fitOf({ size: q.size * 2 }, hw).level === "fits" && (!!hw.gpu || q.size <= READS_WITHOUT_GPU * GB);
    for (const name of PREFERRED) {
      const q = fits.find((x) => x.quant === name && (name === "Q4_K_M" || roomy(x)));
      if (q) return q;
    }
  }
  if (fits.length) return [...fits].sort((a, b) => bitsOf(b.quant) - bitsOf(a.quant) || b.size - a.size)[0];
  return pool[0];
}

/** A size estimate from a parameter count, for search results whose files haven't been listed yet. */
export const estimateSize = (params: number, quant = "Q4_K_M") => Math.round((params * bitsOf(quant)) / 8);

// ---- Hugging Face's answers ----

export interface SearchResult {
  repo: string;
  downloads: number;
  likes: number;
  /** The model's terms must be accepted on Hugging Face before it downloads. */
  gated: boolean;
  /** Parameters, from the GGUF's metadata (null when Hugging Face doesn't say). */
  params: number | null;
  updated: string | null;
}

/** Models a chat can use: text generation, or ones that also read images; speech and embedding models are left out. */
const CHAT_TAGS = new Set(["text-generation", "image-text-to-text", "text2text-generation"]);
/** Hugging Face's name for each task. */
const TASK_OF = { embed: "feature-extraction", speak: "text-to-speech", listen: "automatic-speech-recognition" } as const;
/** Repositories whose models are nothing without their second file. */
export const SPEECH_TASKS: readonly string[] = [TASK_OF.speak, TASK_OF.listen];
/** Tasks that mark a repository as something else when it has no pipeline tag (many GGUF repositories only carry it in `tags`). */
const OTHER_TASKS = new Set(["feature-extraction", "sentence-similarity", "text-ranking", "text-classification", "automatic-speech-recognition", "text-to-speech", "text-to-audio", "text-to-image"]);

/** `/api/models?filter=…&expand[]=gguf…`, checked: models with a valid id that a chat can use. */
export function parseSearch(json: unknown, job: SearchJob = "chat"): SearchResult[] {
  if (!Array.isArray(json)) return [];
  const out: SearchResult[] = [];
  for (const r of json.slice(0, 50)) {
    if (!r || typeof r !== "object") continue;
    const m = r as Record<string, unknown>;
    if (!repoIdOk(m.id)) continue;
    const only = job === "chat" ? null : TASK_OF[job];
    if (only && m.pipeline_tag !== only && !(Array.isArray(m.tags) && m.tags.includes(only))) continue;
    if (!only && typeof m.pipeline_tag === "string" && !CHAT_TAGS.has(m.pipeline_tag)) continue;
    if (!only && typeof m.pipeline_tag !== "string" && Array.isArray(m.tags) && m.tags.some((t) => typeof t === "string" && OTHER_TASKS.has(t))) continue;
    const gguf = m.gguf && typeof m.gguf === "object" ? (m.gguf as Record<string, unknown>) : null;
    const total = gguf && typeof gguf.total === "number" && gguf.total > 0 ? gguf.total : null;
    out.push({
      repo: m.id,
      downloads: typeof m.downloads === "number" ? m.downloads : 0,
      likes: typeof m.likes === "number" ? m.likes : 0,
      gated: m.gated === true || m.gated === "auto" || m.gated === "manual",
      params: total,
      updated: typeof m.lastModified === "string" ? m.lastModified : null,
    });
  }
  return out;
}

/** `/api/models/<repo>/tree/main?recursive=true`, checked: its .gguf files with their sizes. */
export function parseTree(json: unknown): { path: string; size: number }[] {
  if (!Array.isArray(json)) return [];
  const out: { path: string; size: number }[] = [];
  for (const f of json) {
    if (!f || typeof f !== "object") continue;
    const e = f as Record<string, unknown>;
    if (e.type !== "file" || !repoPathOk(e.path)) continue;
    const lfs = e.lfs && typeof e.lfs === "object" ? (e.lfs as Record<string, unknown>) : null;
    const size = typeof lfs?.size === "number" ? lfs.size : typeof e.size === "number" ? e.size : 0;
    if (size > 0) out.push({ path: e.path, size });
  }
  return out;
}

/** The engine a model runs on: llama-server (GGUF) or MLX's server. */
export type Engine = "llama" | "mlx";

/** Hugging Face's search address for a query: models in an engine's format, most downloaded first. */
export function searchUrl(query: string, engine: Engine = "llama", origin = "https://huggingface.co", job: SearchJob = "chat"): string {
  const u = new URL(`${origin}/api/models`);
  u.searchParams.set("search", query.trim().slice(0, 100));
  u.searchParams.set("filter", engine === "mlx" ? "mlx" : "gguf");
  if (job !== "chat") u.searchParams.append("filter", TASK_OF[job]);
  u.searchParams.set("sort", "downloads");
  u.searchParams.set("direction", "-1");
  u.searchParams.set("limit", "30");
  for (const e of ["gguf", "downloads", "likes", "gated", "lastModified", "pipeline_tag", "tags"]) u.searchParams.append("expand[]", e);
  return u.toString();
}

/** What a Hugging Face error status means for the user (local-models.ts words it from the catalog). */
export function httpProblem(status: number): "gated" | "missing" | "limited" | "other" {
  if (status === 401 || status === 403) return "gated";
  if (status === 404) return "missing";
  if (status === 429) return "limited";
  return "other";
}

// ---- Recommended models ----

/** What a recommended model got on the app scoreboard (docs/product/scoreboard.md#local-models). */
export type { Score } from "@/lib/models/local-catalog";

export interface Suggestion {
  repo: string;
  name: string;
  quant: string;
  /** Download size of `quant`, bytes. */
  size: number;
  fit: Fit;
  recommended: boolean;
  score: Score | null;
  /** The best model for this computer: the highest ranked that fits. */
  top: boolean;
  rank: number;
  /** The day it joined the list (`CatalogModel.added`). */
  added: string;
}

/**
 * The recommended models for this computer (web/src/lib/models/local-catalog.ts, the bundled list or a newer one the app
 * fetched; no network needed here), each at the size `pickQuant` would choose. Ones that run well here are recommended:
 * they fit in memory and on the disk and, without a graphics card, aren't too slow. The highest ranked of them is the top
 * pick. Where a graphics card is too small for any of them, they are judged as on a computer without one.
 */
export function suggestions(hw: Hardware, catalog: Catalog = BUNDLED_CATALOG): Suggestion[] {
  const judged = (on: Hardware) =>
    catalog.models.map((c) => {
      const sizes = Object.entries(c.sizes).map(([quant, gb]) => ({ quant, files: [], size: gb * GB }));
      const q = pickQuant(sizes, on)!;
      const fit = fitOf(q, on);
      const quick = !!on.gpu || (c.reads ?? q.size / GB) <= READS_WITHOUT_GPU;
      return { repo: c.repo, name: c.name, quant: q.quant, size: q.size, fit, recommended: fit.level === "fits" && !fit.diskShort && quick, score: c.score ?? null, top: false, rank: c.rank, added: c.added };
    });
  const here = judged(hw);
  const list = hw.gpu && !here.some((s) => s.fit.level === "fits") ? judged({ ...hw, gpu: null }) : here;
  const best = Math.max(...list.filter((s) => s.recommended).map((s) => s.rank));
  return list.map((s) => ({ ...s, top: s.rank === best }));
}
