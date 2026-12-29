/**
 * Models other apps have already downloaded (docs/product/local-models.md#models-you-already-have): Ollama's and LM
 * Studio's, so trying NeuralGTR doesn't mean a second copy of a large file. They are only read, and used where they
 * are: nothing is copied, changed or deleted.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { mlxFolder } from "./local-mlx-rules.js";
import { notAModel, encoderFile } from "./local-rules.js";

export interface FoundModel {
  /** Stands for the path in the page's calls: the page never sends a path. */
  id: string;
  name: string;
  path: string;
  size: number;
  app: "Ollama" | "LM Studio";
  engine: "llama" | "mlx";
  /** Its image encoder, a file of its own there. */
  encoder?: { path: string; size: number };
}

const ID = (file: string) => createHash("sha256").update(file).digest("hex").slice(0, 16);

/** A folder's entries, or none when it isn't there or can't be read. */
const entries = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
const folders = (dir: string) => entries(dir).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name);
const fileSize = (file: string) => {
  try {
    const s = statSync(file);
    return s.isFile() ? s.size : 0;
  } catch {
    return 0;
  }
};

/**
 * Ollama's library: a manifest per model and tag (`manifests/<registry>/<namespace>/<model>/<tag>`) names its weights by
 * digest, kept as `blobs/sha256-<digest>`. Models whose weights aren't one GGUF file are left out, and so are cloud
 * models, which have none.
 */
function ollama(root: string): FoundModel[] {
  const out: FoundModel[] = [];
  const base = path.join(root, "manifests");
  for (const registry of folders(base)) {
    for (const space of folders(path.join(base, registry))) {
      for (const model of folders(path.join(base, registry, space))) {
        for (const tag of entries(path.join(base, registry, space, model))) {
          if (!tag.isFile()) continue;
          try {
            const manifest = JSON.parse(readFileSync(path.join(base, registry, space, model, tag.name), "utf8")) as { layers?: { mediaType?: unknown; digest?: unknown }[] };
            const weights = (manifest.layers ?? []).filter((l) => l.mediaType === "application/vnd.ollama.image.model");
            const digest = /^sha256:([0-9a-f]{64})$/.exec(String(weights[0]?.digest))?.[1];
            if (weights.length !== 1 || !digest) continue;
            const file = path.join(root, "blobs", `sha256-${digest}`);
            const size = fileSize(file);
            const eyes = /^sha256:([0-9a-f]{64})$/.exec(String((manifest.layers ?? []).find((l) => l.mediaType === "application/vnd.ollama.image.projector")?.digest))?.[1];
            const encoder = eyes ? path.join(root, "blobs", `sha256-${eyes}`) : "";
            const beside = encoder && fileSize(encoder) ? { path: encoder, size: fileSize(encoder) } : undefined;
            const name = `${space === "library" ? "" : `${space}/`}${model}${tag.name === "latest" ? "" : `:${tag.name}`}`;
            if (size) out.push({ id: ID(file), name, path: file, size, app: "Ollama", engine: "llama", ...(beside ? { encoder: beside } : {}) });
          } catch {
            // Not a manifest, or half written: skipped.
          }
        }
      }
    }
  }
  return out;
}

/** LM Studio's library: `<publisher>/<repository>/` with a GGUF file (the first part of a split one) or an MLX model's files. */
function lmStudio(root: string): FoundModel[] {
  const out: FoundModel[] = [];
  for (const publisher of folders(root)) {
    for (const repo of folders(path.join(root, publisher))) {
      const dir = path.join(root, publisher, repo);
      const mlx = mlxFolder(dir);
      if (mlx) out.push({ id: ID(dir), name: repo, path: dir, size: mlx.size, app: "LM Studio", engine: "mlx" });
      const files = entries(dir).map((e) => e.name);
      const encoder = encoderFile(files.filter((f) => /\.gguf$/i.test(f)).map((f) => ({ path: f, size: fileSize(path.join(dir, f)) })).filter((f) => f.size));
      const beside = encoder ? { path: path.join(dir, encoder.path), size: encoder.size } : undefined;
      for (const f of files) {
        const split = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i.exec(f);
        if (!/\.gguf$/i.test(f) || notAModel(f) || (split && Number(split[2]) !== 1)) continue;
        const parts = split ? files.filter((x) => x.startsWith(`${split[1]}-`) && x.endsWith(`-of-${split[3]}.gguf`)) : [f];
        if (split && parts.length !== Number(split[3])) continue;
        const size = parts.reduce((n, p) => n + fileSize(path.join(dir, p)), 0);
        if (size) out.push({ id: ID(path.join(dir, f)), name: (split ? split[1] : f).replace(/\.gguf$/i, ""), path: path.join(dir, f), size, app: "LM Studio", engine: "llama", ...(beside ? { encoder: beside } : {}) });
      }
    }
  }
  return out;
}

/** Where LM Studio keeps its models when the user moved them (its settings' `downloadsFolder`). */
function lmStudioMoved(home: string): string[] {
  try {
    const dir = (JSON.parse(readFileSync(path.join(home, ".lmstudio", "settings.json"), "utf8")) as { downloadsFolder?: unknown }).downloadsFolder;
    return typeof dir === "string" && path.isAbsolute(dir) ? [dir] : [];
  } catch {
    return [];
  }
}

/** Every model the two apps have here, each file once. */
export function findModels(o: { home: string; platform: string; env: Record<string, string | undefined> }): FoundModel[] {
  const own = o.env.OLLAMA_MODELS;
  const ollamaRoots = [...(own && path.isAbsolute(own) ? [own] : []), path.join(o.home, ".ollama", "models"), ...(o.platform === "linux" ? ["/usr/share/ollama/.ollama/models"] : [])];
  const studioRoots = [...lmStudioMoved(o.home), path.join(o.home, ".lmstudio", "models"), path.join(o.home, ".cache", "lm-studio", "models")];
  const found = [...ollamaRoots.filter(existsSync).flatMap(ollama), ...studioRoots.filter(existsSync).flatMap(lmStudio)];
  return [...new Map(found.map((m) => [m.path, m])).values()];
}
