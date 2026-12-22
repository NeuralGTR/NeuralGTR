import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findModels } from "./local-found";

let home: string;
beforeEach(() => (home = mkdtempSync(path.join(os.tmpdir(), "ngtr-found-"))));
afterEach(() => rmSync(home, { recursive: true, force: true }));
const put = (file: string, data: string | object = "weights") => {
  const p = path.join(home, file);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, typeof data === "string" ? data : JSON.stringify(data));
};
const find = (env: Record<string, string> = {}) => findModels({ home, platform: "darwin", env }).map((m) => [m.app, m.name, m.engine, path.relative(home, m.path)]);
const hex = (c: string) => c.repeat(64);
const manifest = (digest: string) => ({ layers: [{ mediaType: "application/vnd.ollama.image.model", digest }, { mediaType: "application/vnd.ollama.image.params", digest: `sha256:${hex("f")}` }] });

describe("models other apps have", () => {
  it("finds nothing where there is nothing", () => expect(find()).toEqual([]));

  it("finds Ollama's models by name, each file once", () => {
    put(`.ollama/models/blobs/sha256-${hex("a")}`);
    put(".ollama/models/manifests/registry.ollama.ai/library/qwen3.5/latest", manifest(`sha256:${hex("a")}`));
    put(`.ollama/models/blobs/sha256-${hex("b")}`);
    put(".ollama/models/manifests/hf.co/someone/tiny-GGUF/Q4_K_M", manifest(`sha256:${hex("b")}`));
    expect(find()).toEqual([
      ["Ollama", "someone/tiny-GGUF:Q4_K_M", "llama", `.ollama/models/blobs/sha256-${hex("b")}`],
      ["Ollama", "qwen3.5", "llama", `.ollama/models/blobs/sha256-${hex("a")}`],
    ]);
  });

  it.each<[string, string | object]>([
    ["weights that aren't there", manifest(`sha256:${hex("c")}`)],
    ["a digest that points out of the folder", manifest("sha256:../../../../etc/passwd")],
    ["no weights (a cloud model)", { layers: [] }],
    ["nonsense", "{"],
  ])("leaves out an Ollama model with %s", (_name, data) => {
    put(".ollama/models/manifests/registry.ollama.ai/library/x/latest", data);
    expect(find()).toEqual([]);
  });

  it("finds LM Studio's GGUF and MLX models, split ones once and whole, without add-ons", () => {
    const gguf = ".lmstudio/models/org/Tiny-GGUF";
    for (const f of ["Tiny-Q4_K_M.gguf", "mmproj-Tiny.gguf", "mtp-Tiny-Q8_0.gguf", "Big-00001-of-00002.gguf", "Big-00002-of-00002.gguf", "Half-00001-of-00002.gguf"]) put(`${gguf}/${f}`);
    put(".lmstudio/models/mlx-community/Tiny-4bit/config.json", { model_type: "qwen3" });
    put(".lmstudio/models/mlx-community/Tiny-4bit/model.safetensors");
    expect(find().sort()).toEqual([
      ["LM Studio", "Big", "llama", `${gguf}/Big-00001-of-00002.gguf`],
      ["LM Studio", "Tiny-4bit", "mlx", ".lmstudio/models/mlx-community/Tiny-4bit"],
      ["LM Studio", "Tiny-Q4_K_M", "llama", `${gguf}/Tiny-Q4_K_M.gguf`],
    ]);
  });

  it("finds each app's image encoder with its model", () => {
    put(`.ollama/models/blobs/sha256-${hex("a")}`);
    put(`.ollama/models/blobs/sha256-${hex("b")}`, "encoder");
    const m = manifest(`sha256:${hex("a")}`);
    put(".ollama/models/manifests/registry.ollama.ai/library/sees/latest", { layers: [...m.layers, { mediaType: "application/vnd.ollama.image.projector", digest: `sha256:${hex("b")}` }] });
    put(".lmstudio/models/org/Tiny-GGUF/Tiny-Q4_K_M.gguf");
    put(".lmstudio/models/org/Tiny-GGUF/mmproj-Tiny-F16.gguf", "encoder");
    expect(findModels({ home, platform: "darwin", env: {} }).map((x) => x.encoder && [path.basename(x.encoder.path), x.encoder.size])).toEqual([
      [`sha256-${hex("b")}`, 7],
      ["mmproj-Tiny-F16.gguf", 7],
    ]);
  });

  it("looks where the user moved them", () => {
    put("moved/org/T-GGUF/T.gguf");
    put(".lmstudio/settings.json", { downloadsFolder: path.join(home, "moved") });
    put(`ollama/blobs/sha256-${hex("a")}`);
    put("ollama/manifests/registry.ollama.ai/library/q/4b", manifest(`sha256:${hex("a")}`));
    expect(find({ OLLAMA_MODELS: path.join(home, "ollama") }).map((m) => m[1])).toEqual(["q:4b", "T"]);
  });
});
