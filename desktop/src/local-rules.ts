/**
 * Pure rules for local models (local-models.ts), unit tested in local-rules.test.ts. docs/product/desktop.md#local-models
 *
 * - which Hugging Face addresses, repositories and files the app downloads;
 * - how much memory a GGUF needs and whether this computer has it (`fitOf`): recommended, tight or too big. Too big is a
 *   warning, never a block: the user may download any model;
 * - which quantization to download for this computer (`pickQuant`);
 * - Hugging Face's search and file-list answers, checked where they enter.
 */

const GB = 1e9;

/** Downloads come only from Hugging Face over HTTPS, and only .gguf files. */
export function modelDownloadAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ["huggingface.co", "hf.co"].includes(u.hostname) && /\.gguf$/i.test(u.pathname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** A Hugging Face repository id, `owner/name`. */
export function repoIdOk(repo: unknown): repo is string {
  return typeof repo === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(repo) && !repo.includes("..");
}

/** A file inside a repository: a relative .gguf path, no `..`, nothing absolute. */
export function repoPathOk(p: unknown): p is string {
  return typeof p === "string" && p.length <= 300 && /\.gguf$/i.test(p) && !p.startsWith("/") && !p.includes("\\") && p.split("/").every((s) => s && s !== "." && s !== "..");
}

/** Where a repository's file downloads from (Hugging Face redirects it to its file store). */
export const resolveUrl = (repo: string, file: string) => `https://huggingface.co/${repo}/resolve/main/${file.split("/").map(encodeURIComponent).join("/")}`;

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

/** llama-server's arguments, as scripts/serve/gguf.sh runs it: loopback only, all layers on the GPU, the model's own chat template. */
export function llamaArgs(o: { model: string; port: number; alias: string; ctx: number }): string[] {
  return ["-m", o.model, "--host", "127.0.0.1", "--port", String(o.port), "--alias", o.alias, "-c", String(o.ctx), "-ngl", "99", "--jinja", "-fa", "on", "--reasoning-format", "deepseek"];
}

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

/** About what llama-server needs on top of the file: the context's KV cache and working buffers at a few thousand tokens and more. */
export const needFor = (size: number) => Math.round(size * 1.1 + 1.5 * GB);

/**
 * Whether a model of `size` bytes fits this computer.
 * - Apple silicon: macOS lets the GPU use about two thirds of memory; with room left for the system and other apps, 60% (70% above 36 GB). Within that it fits;
 *   up to 85% of memory it still runs but crowds other apps (tight); above that it is too big.
 * - A separate GPU: within 90% of its memory it fits (all layers there); with the rest spilling into memory it is tight.
 * - CPU only: within 60% of memory it fits; up to 80% is tight.
 */
export function fitOf(size: number, hw: Hardware): Fit {
  const need = needFor(size);
  const diskShort = hw.freeDisk !== null && hw.freeDisk < size + GB;
  const fit = (level: FitLevel, memory: number, gpu: boolean): Fit => ({ level, need, memory, gpu, diskShort });
  if (hw.gpu?.unified) {
    const budget = hw.memory * (hw.memory > 36 * GB ? 0.7 : 0.6);
    return fit(need <= budget ? "fits" : need <= hw.memory * 0.85 ? "tight" : "too-big", hw.memory, true);
  }
  if (hw.gpu) {
    if (need <= hw.gpu.vram * 0.9) return fit("fits", hw.gpu.vram, true);
    return fit(need <= hw.gpu.vram * 0.9 + hw.memory * 0.6 ? "tight" : "too-big", hw.memory, false);
  }
  return fit(need <= hw.memory * 0.6 ? "fits" : need <= hw.memory * 0.8 ? "tight" : "too-big", hw.memory, false);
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
 * A vision projector or importance-matrix file, not a model llama-server can run on its own. Repositories name them
 * `mmproj-M-F16.gguf` or `M.mmproj-Q8_0.gguf`, so the word can be anywhere in the file's name.
 */
export const notAModel = (file: string) => /mmproj|imatrix/i.test(file.split("/").pop() ?? file);

/** A repository's .gguf files as quantizations (split files joined, the vision projector and imatrix files left out), smallest first. */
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

/** The default sizes, best first: above Q4_K_M only when there is plenty of room, since it is the usual sweet spot. */
const PREFERRED = ["Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M"];

/**
 * The quantization to download for this computer:
 * 1. Q4_K_M, or a better one of Q5_K_M / Q6_K / Q8_0 that needs at most half of what fits (small models lose the most
 *    to quantization, and have the room);
 * 2. else the best quantization that fits;
 * 3. else the smallest (the page shows it as too big, and the user may still get it).
 * Full-precision files (F16, BF16, F32) only when there is nothing else.
 */
export function pickQuant(quants: Quant[], hw: Hardware): Quant | null {
  if (!quants.length) return null;
  const quantized = quants.filter((q) => !/^B?F\d/.test(q.quant));
  const pool = quantized.length ? quantized : quants;
  const fits = pool.filter((q) => fitOf(q.size, hw).level === "fits");
  const base = fits.find((q) => q.quant === "Q4_K_M");
  if (base) {
    const roomy = (q: Quant) => fitOf(q.size * 2, hw).level === "fits";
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
/** Tasks that mark a repository as something else when it has no pipeline tag (many GGUF repositories only carry it in `tags`). */
const OTHER_TASKS = new Set(["feature-extraction", "sentence-similarity", "text-ranking", "text-classification", "automatic-speech-recognition", "text-to-speech", "text-to-audio", "text-to-image"]);

/** `/api/models?filter=gguf&expand[]=gguf…`, checked: models with a valid id that a chat can use. */
export function parseSearch(json: unknown): SearchResult[] {
  if (!Array.isArray(json)) return [];
  const out: SearchResult[] = [];
  for (const r of json.slice(0, 50)) {
    if (!r || typeof r !== "object") continue;
    const m = r as Record<string, unknown>;
    if (!repoIdOk(m.id)) continue;
    if (typeof m.pipeline_tag === "string" && !CHAT_TAGS.has(m.pipeline_tag)) continue;
    if (typeof m.pipeline_tag !== "string" && Array.isArray(m.tags) && m.tags.some((t) => typeof t === "string" && OTHER_TASKS.has(t))) continue;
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

/** Hugging Face's search address for a query: GGUF models, most downloaded first. */
export function searchUrl(query: string): string {
  const u = new URL("https://huggingface.co/api/models");
  u.searchParams.set("search", query.trim().slice(0, 100));
  u.searchParams.set("filter", "gguf");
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

/**
 * Open models to recommend, small to large (Apache-2.0 Qwen models; links checked 2026-11-30). Each shows with the
 * quantization `pickQuant` would choose here and is marked recommended when it fits; the largest one that fits is the
 * top pick (the picker offers it in one click).
 */
export const CURATED = [
  { repo: "unsloth/Qwen3-1.7B-GGUF", name: "Qwen3 1.7B", params: 2.03e9 },
  { repo: "unsloth/Qwen3-4B-Instruct-2507-GGUF", name: "Qwen3 4B Instruct", params: 4.02e9 },
  { repo: "unsloth/Qwen3-8B-GGUF", name: "Qwen3 8B", params: 8.19e9 },
  { repo: "unsloth/Qwen3-14B-GGUF", name: "Qwen3 14B", params: 14.77e9 },
  { repo: "unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF", name: "Qwen3 30B A3B Instruct", params: 30.53e9 },
] as const;

export interface Suggestion {
  repo: string;
  name: string;
  quant: string;
  /** Estimated download size of `quant`, bytes. */
  size: number;
  fit: Fit;
  recommended: boolean;
  /** The best model for this computer: the largest that fits. */
  top: boolean;
}

/** The curated models for this computer, from their parameter counts (no network needed). */
export function suggestions(hw: Hardware): Suggestion[] {
  const list = CURATED.map((c) => {
    const est = PREFERRED.map((quant) => ({ quant, files: [], size: estimateSize(c.params, quant) }));
    const q = pickQuant(est, hw) ?? est[est.length - 1];
    const fit = fitOf(q.size, hw);
    return { repo: c.repo, name: c.name, quant: q.quant, size: q.size, fit, recommended: fit.level === "fits", top: false };
  });
  const top = list.filter((s) => s.recommended).pop();
  if (top) top.top = true;
  return list;
}
