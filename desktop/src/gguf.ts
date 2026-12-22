/**
 * What a GGUF file's header says about running it (docs/product/local-models.md#context-and-memory): the context it was
 * trained for and how much memory each token of context takes, read from the metadata and the list of tensors.
 * Only the header is read, never the weights. A file that isn't GGUF, or is cut short, gives null: the rules in
 * local-rules.ts then fall back to an estimate from the file's size.
 */

import { closeSync, openSync, readSync } from "node:fs";

/** One layer's share of the context cache, in values per token; `window` caps how many tokens it keeps (sliding-window attention). */
export interface CacheLayer {
  values: number;
  window: number | null;
}

export interface GgufInfo {
  arch: string;
  /** The context the model was trained for, tokens (null when the file doesn't say). */
  trained: number | null;
  /** Layers with an attention cache. Layers of hybrid models that keep a fixed-size state instead aren't listed. */
  cache: CacheLayer[];
  /** The file carries the model's own multi-token-prediction layers, so it can draft for itself. */
  mtp: boolean;
  /** An embedding model: it turns text into vectors and doesn't write (llama-server runs it with `--embeddings`). */
  embed?: boolean;
  /** A decision model, by the kind its header names: it answers typed questions with probabilities. */
  decision?: string | null;
  /** The one job its makers tagged it for, when that is speech: language models all look alike without it. */
  task?: "speak" | "listen" | null;
  /** What a second file (`mmproj`) adds to its model; missing on a model's own file. */
  encodes?: { sees: boolean; hears: boolean; speaks: boolean };
  /** The size of the vectors the model reads, or of the ones an encoder makes: the two must match to work together. */
  width?: number | null;
  /** An adapter for a model of the same architecture, and its kind ("lora"); missing on a model. */
  adapter?: string;
}

/**
 * Embedding models say how their vectors are pooled (`<arch>.pooling_type`: 1 mean, 2 CLS, 3 last); encoder-only
 * architectures can't write at all. Rerankers (pooling 4, rank) are neither chat nor embedding models here.
 */
const ENCODERS = new Set(["bert", "nomic-bert", "nomic-bert-moe", "jina-bert-v2", "jina-bert-v3", "modern-bert", "neo-bert", "eurobert", "t5encoder"]);
const isEmbedding = (arch: string, pooling: Value | undefined) => (typeof pooling === "number" ? pooling >= 1 && pooling <= 3 : ENCODERS.has(arch));

type Value = number | string | boolean | Value[];

/** Numbers of a tokenizer's arrays aren't kept: nothing here needs them, and they are most of the header. */
const KEEP_ARRAY = 4096;
/** No header is near this; past it the file is broken or not what it says. */
const MAX_HEADER = 512 * 1024 * 1024;
const MAX_COUNT = 10_000_000;

/** Reads a file front to back in chunks. Every read past the end throws, which `readGguf` turns into null. */
class Reader {
  private chunk = Buffer.alloc(0);
  private at = 0;
  private offset = 0;
  private readonly fd: number;

  constructor(fd: number) {
    this.fd = fd;
  }

  take(n: number): Buffer {
    if (n < 0 || this.offset + n > MAX_HEADER) throw new Error("header too long");
    if (this.chunk.length - this.at < n) {
      const rest = this.chunk.subarray(this.at);
      const next = Buffer.alloc(Math.max(n - rest.length, 1 << 20));
      const got = readSync(this.fd, next, 0, next.length, this.offset);
      this.offset += got;
      this.chunk = Buffer.concat([rest, next.subarray(0, got)]);
      this.at = 0;
      if (this.chunk.length < n) throw new Error("file ends early");
    }
    const out = this.chunk.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }

  u32 = () => this.take(4).readUInt32LE();
  u64 = () => Number(this.take(8).readBigUInt64LE());
  count(): number {
    const n = this.u64();
    if (n > MAX_COUNT) throw new Error("count too large");
    return n;
  }
  string = () => this.take(this.count()).toString("utf8");
}

/** GGUF's value types by number (ggml/docs/gguf.md): how each is read. 8 is a string and 9 an array. */
const SCALARS: Record<number, (r: Reader) => number | boolean> = {
  0: (r) => r.take(1).readUInt8(),
  1: (r) => r.take(1).readInt8(),
  2: (r) => r.take(2).readUInt16LE(),
  3: (r) => r.take(2).readInt16LE(),
  4: (r) => r.u32(),
  5: (r) => r.take(4).readInt32LE(),
  6: (r) => r.take(4).readFloatLE(),
  7: (r) => r.take(1).readUInt8() !== 0,
  10: (r) => r.u64(),
  11: (r) => Number(r.take(8).readBigInt64LE()),
  12: (r) => r.take(8).readDoubleLE(),
};

function readValue(r: Reader, type: number, depth = 0): Value {
  if (type === 8) return r.string();
  if (type === 9) {
    if (depth > 4) throw new Error("arrays nested too deep");
    const of = r.u32();
    const n = r.count();
    const out: Value[] = [];
    for (let i = 0; i < n; i++) {
      const v = readValue(r, of, depth + 1);
      if (n <= KEEP_ARRAY) out.push(v);
    }
    return out;
  }
  const read = SCALARS[type];
  if (!read) throw new Error(`unknown value type ${type}`);
  return read(r);
}

const num = (v: Value | undefined): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
/** A per-layer setting: one number for every layer, or an array with one each. */
const at = (v: Value | undefined, layer: number): number | null => (Array.isArray(v) ? (typeof v[layer] === "number" ? (v[layer] as number) : null) : num(v));

/**
 * The attention cache, layer by layer. A layer's key and value sizes are its `attn_k` and `attn_v` tensors' output
 * sizes, so hybrid models count only their attention layers; models that name them otherwise (compressed attention,
 * one joint `attn_qkv`) use the metadata's head counts, which is never too little.
 */
function cacheLayers(arch: string, meta: Map<string, Value>, outputs: Map<string, number>): CacheLayer[] {
  const get = (k: string) => meta.get(`${arch}.${k}`);
  // The prediction layers at the end run in the draft's own context, not the chat's.
  const layers = Math.max(0, (num(get("block_count")) ?? 0) - (num(get("nextn_predict_layers")) ?? 0));
  const shared = num(get("attention.shared_kv_layers")) ?? 0;
  const sliding = num(get("attention.sliding_window"));
  const pattern = get("attention.sliding_window_pattern");
  const out: CacheLayer[] = [];
  const separate = [...outputs.keys()].some((k) => k.endsWith(".attn_k.weight"));
  for (let i = 0; i < layers - shared; i++) {
    let values = (outputs.get(`blk.${i}.attn_k.weight`) ?? 0) + (outputs.get(`blk.${i}.attn_v.weight`) ?? 0);
    if (!values && separate) continue;
    if (!values) {
      const heads = at(get("attention.head_count"), i) ?? 0;
      const kv = at(get("attention.head_count_kv"), i) ?? heads;
      const size = num(get("attention.key_length")) ?? (heads ? (num(get("embedding_length")) ?? 0) / heads : 0);
      values = kv * (size + (num(get("attention.value_length")) ?? size));
    }
    if (values) out.push({ values, window: sliding && Array.isArray(pattern) && pattern[i] === true ? sliding : null });
  }
  return out;
}

/** The job in a file's `general.tags`: Hugging Face's names for the tasks. */
function taskOf(tags: Value | undefined): GgufInfo["task"] {
  if (!Array.isArray(tags)) return null;
  return tags.includes("text-to-speech") ? "speak" : tags.includes("automatic-speech-recognition") ? "listen" : null;
}

/** What an encoder file is for. A voice model's audio encoder only takes in the voice to copy (`…_spkenc`), it doesn't hear. */
function encodesOf(get: (key: string) => Value | undefined): GgufInfo["encodes"] {
  const hears = get("clip.has_audio_encoder") === true && !String(get("clip.audio.projector_type") ?? "").endsWith("_spkenc");
  const speaks = get("clip.has_gen_audio_encoder") === true;
  // Files made before there were others don't say: they are image encoders.
  const sees = get("clip.has_vision_encoder") === true || !(speaks || get("clip.has_audio_encoder") === true);
  return { sees, hears, speaks };
}

/** A GGUF file's header, or null when it can't be read as one. */
export function readGguf(file: string): GgufInfo | null {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const r = new Reader(fd);
    if (r.take(4).toString("latin1") !== "GGUF" || r.u32() < 2) return null;
    const tensors = r.count();
    const entries = r.count();
    const meta = new Map<string, Value>();
    for (let i = 0; i < entries; i++) {
      const key = r.string();
      meta.set(key, readValue(r, r.u32()));
    }
    const arch = meta.get("general.architecture");
    if (typeof arch !== "string") return null;
    // A tensor's dimensions are stored input first: the second is a weight matrix's output size.
    const outputs = new Map<string, number>();
    for (let i = 0; i < tensors; i++) {
      const name = r.string();
      const dims = Array.from({ length: Math.min(r.u32(), 8) }, () => r.u64());
      r.u32();
      r.u64();
      if (dims.length > 1) outputs.set(name, dims[1]);
    }
    // A split model's first part lists only its own tensors, so its layers are counted from the metadata alone.
    if ((num(meta.get("split.count")) ?? 1) > 1) outputs.clear();
    const blocks = num(meta.get(`${arch}.block_count`)) ?? 0;
    const predict = num(meta.get(`${arch}.nextn_predict_layers`)) ?? 0;
    const decision = meta.get(`${arch}.decision.type`);
    return {
      arch,
      trained: num(meta.get(`${arch}.context_length`)),
      cache: cacheLayers(arch, meta, outputs),
      mtp: predict > 0 && [...outputs.keys()].some((k) => k.startsWith(`blk.${blocks - predict}.`)),
      embed: isEmbedding(arch, meta.get(`${arch}.pooling_type`)),
      decision: typeof decision === "string" ? decision : null,
      task: taskOf(meta.get("general.tags")),
      ...(meta.get("general.type") === "adapter" ? { adapter: String(meta.get("adapter.type")) } : {}),
      ...(arch === "clip" ? { encodes: encodesOf((k) => meta.get(k)) } : {}),
      width: arch === "clip" ? (["vision", "audio", "gen.audio"].map((k) => num(meta.get(`clip.${k}.projection_dim`))).find(Boolean) ?? null) : num(meta.get(`${arch}.embedding_length`)),
    };
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
