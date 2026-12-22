/**
 * Rules for models in MLX's format (docs/product/local-models.md#the-mlx-engine), unit tested in local-rules.test.ts: which
 * of a repository's files are downloaded, what a model's config says about the memory its context takes, and the
 * arguments and environment of MLX's server.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import type { GgufInfo } from "./gguf.js";
import mlxCache from "./mlx-cache.py";

/**
 * The files of an MLX model: weights, configuration, the tokenizer and the chat template, at the top of the repository.
 * Python files in a repository are never downloaded, and the server is never told to trust one.
 */
export const mlxFileOk = (p: unknown): p is string => typeof p === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(?:safetensors|json|jinja|txt|model)$/.test(p) && !p.includes("..");

/** `/api/models/<repo>/tree/main`, checked: the model's files with their sizes, or none when it isn't a complete MLX model. */
export function mlxFiles(json: unknown): { path: string; size: number }[] {
  if (!Array.isArray(json)) return [];
  const out = json.flatMap((f: { type?: unknown; path?: unknown; size?: unknown; lfs?: { size?: unknown } } | null) => {
    if (!f || f.type !== "file" || !mlxFileOk(f.path)) return [];
    const size = typeof f.lfs?.size === "number" ? f.lfs.size : typeof f.size === "number" ? f.size : 0;
    return [{ path: f.path, size }];
  });
  return out.some((f) => f.path === "config.json") && out.some((f) => f.path.endsWith(".safetensors")) ? out : [];
}

/** The folder a repository's MLX files are kept in, inside the models folder. */
export const mlxFolderName = (repo: string) => `${repo.replace("/", "--")}.mlx`;

/** MLX keeps the context cache in half precision. */
export const MLX_BYTES = 2;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/** What an MLX model's config.json says about its context, in the terms of a GGUF's header; null when it can't be read. */
export function mlxInfo(config: unknown): GgufInfo | null {
  if (!config || typeof config !== "object") return null;
  const top = config as Record<string, unknown>;
  if (typeof top.model_type !== "string") return null;
  // Models that also read images keep the language model's settings one level down.
  const c = (top.text_config && typeof top.text_config === "object" ? top.text_config : top) as Record<string, unknown>;
  const heads = num(c.num_attention_heads);
  const size = num(c.head_dim) ?? (heads ? (num(c.hidden_size) ?? 0) / heads : 0);
  const values = 2 * (num(c.num_key_value_heads) ?? heads ?? 0) * size;
  const types = Array.isArray(c.layer_types) ? c.layer_types : [];
  const layers = (num(c.num_hidden_layers) ?? 0) - (num(c.num_kv_shared_layers) ?? 0);
  const sliding = num(c.sliding_window);
  const cache = Array.from({ length: Math.max(0, layers) }, (_, i) => String(types[i] ?? "full_attention")).flatMap((t) =>
    // Hybrid models' other layers ("linear_attention", "mamba", "conv") keep a fixed-size state.
    !values || !/^(?:full|sliding|chunked)_attention$|^attention$/.test(t) ? [] : [{ values, window: t === "sliding_attention" ? sliding : null }],
  );
  return { arch: top.model_type, trained: num(c.max_position_embeddings), cache, mtp: false };
}

/** An MLX model's folder: its config, weights and size, or null when it isn't one. */
export function mlxFolder(dir: string): { info: GgufInfo; size: number } | null {
  try {
    const names = readdirSync(dir).filter(mlxFileOk);
    if (!names.some((n) => n.endsWith(".safetensors"))) return null;
    const info = mlxInfo(JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8")));
    return info && { info, size: names.reduce((n, f) => n + statSync(path.join(dir, f)).size, 0) };
  } catch {
    return null;
  }
}

/** What keeps an engine's prompts on disk (mlx-cache.py): the folder, the most it may hold, and whose entries are this model's. */
export interface DiskCache {
  dir: string;
  bytes: number;
  model: string;
}
export const diskCacheEnv = (c: DiskCache) => ({ NEURALGTR_CACHE_DIR: c.dir, NEURALGTR_CACHE_BYTES: String(c.bytes), NEURALGTR_CACHE_MODEL: c.model });

/** A reply's length when the request doesn't say: the whole context, as llama-server does (MLX's own default is 512 tokens). */
export function mlxArgs(o: { model: string; port: number; ctx: number; disk?: boolean }): string[] {
  return [
    // Isolated: no packages or settings from the user's own Python.
    ...(o.disk ? ["-I", "-c", mlxCache] : ["-I", "-m", "mlx_lm.server"]),
    ...["--model", o.model, "--host", "127.0.0.1", "--port", String(o.port)],
    // Its default lets any web page read its answers; the app's server is the only caller, and it isn't a page.
    ...["--allowed-origins", "http://127.0.0.1:1", "--max-tokens", String(o.ctx)],
    // Earlier prompts kept to answer faster, within the memory the model was judged with.
    ...["--prompt-cache-bytes", String(1_000_000_000)],
  ];
}

/** MLX's server never goes to the network: the model is on disk, and a name it doesn't know must not be looked up. */
export const MLX_ENV = { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1" };

/** MLX runs on Apple silicon with macOS 14 (Darwin 23) or newer. */
export const mlxSupported = (platform: string, arch: string, release: string) => platform === "darwin" && arch === "arm64" && Number(release.split(".")[0]) >= 23;
