import { describe, expect, it } from "vitest";

import { IDLE, busy, transition, type DownloadEvent, type DownloadState } from "./local-download-machine";
import { mlxArgs, mlxFileOk, mlxFiles, mlxInfo, mlxSupported } from "./local-mlx-rules";
import {
  CONTEXT_CHOICES,
  cacheSize,
  cardOf,
  chosenContext,
  contextFor,
  draftFile,
  fitOf,
  groupQuants,
  hfOrigin,
  httpProblem,
  llamaArgs,
  residentEnv,
  modelDownloadAllowed,
  modelIdFromName,
  needFor,
  parseNvidiaSmi,
  parseWindowsCards,
  parseSearch,
  parseTree,
  pickQuant,
  quantOf,
  repoIdOk,
  repoPathOk,
  resolveUrl,
  searchUrl,
  suggestions,
  type Hardware,
  encoderFile,
  encoderFileName,
  notAModel,
} from "./local-rules";
import { updateFeedUrl } from "./policy";
import { working } from "./local-run-machine";
import { BUNDLED_CATALOG } from "@/lib/models/local-catalog";

const GB = 1e9;
const GiB = 1024 ** 3;
const mac16: Hardware = { platform: "darwin", arch: "arm64", memory: 16 * GiB, cpus: 10, gpu: { name: "Apple GPU", vram: 16 * GiB, unified: true }, freeDisk: 200 * GB };
const mac64: Hardware = { ...mac16, memory: 64 * GiB, gpu: { name: "Apple GPU", vram: 64 * GiB, unified: true } };
const pc8: Hardware = { platform: "linux", arch: "x64", memory: 8 * GiB, cpus: 8, gpu: null, freeDisk: 100 * GB };
const rtx: Hardware = { platform: "win32", arch: "x64", memory: 32 * GiB, cpus: 16, gpu: { name: "RTX 4070", vram: 12 * GiB, unified: false }, freeDisk: 500 * GB };

describe("local models", () => {
  it("downloads only .gguf files from Hugging Face over https", () => {
    expect(modelDownloadAllowed("https://huggingface.co/org/repo/resolve/main/m-Q4_K_M.gguf")).toBe(true);
    expect(modelDownloadAllowed("http://huggingface.co/org/repo/resolve/main/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://evil.com/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://huggingface.co.evil.com/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://huggingface.co/org/repo/resolve/main/run.sh")).toBe(false);
    expect(modelDownloadAllowed("https://u:p@huggingface.co/a.gguf")).toBe(false);
  });

  it("HF_ENDPOINT is only accepted as a bare https origin", () => {
    expect(hfOrigin("https://hf-mirror.com")).toBe("https://hf-mirror.com");
    expect(hfOrigin(" https://hf-mirror.com/ ")).toBe("https://hf-mirror.com");
    expect(hfOrigin("https://hf-mirror.com:8443")).toBe("https://hf-mirror.com:8443");
    expect(hfOrigin("http://hf-mirror.com")).toBe(null);
    expect(hfOrigin("https://hf-mirror.com/path")).toBe(null);
    expect(hfOrigin("https://hf-mirror.com?q=1")).toBe(null);
    expect(hfOrigin("https://hf-mirror.com#x")).toBe(null);
    expect(hfOrigin("https://u:p@hf-mirror.com")).toBe(null);
    expect(hfOrigin("not a url")).toBe(null);
    expect(hfOrigin("")).toBe(null);
    expect(hfOrigin(undefined)).toBe(null);
    expect(hfOrigin(42)).toBe(null);
  });

  it("URLs are built on the HF_ENDPOINT origin when one is set", () => {
    expect(resolveUrl("org/repo", "Q4_K_M/m 1.gguf", "https://hf-mirror.com")).toBe("https://hf-mirror.com/org/repo/resolve/main/Q4_K_M/m%201.gguf");
    expect(resolveUrl("org/repo", "m.gguf")).toBe("https://huggingface.co/org/repo/resolve/main/m.gguf");
    expect(searchUrl("qwen", "llama", "https://hf-mirror.com")).toContain("https://hf-mirror.com/api/models");
    expect(searchUrl("qwen")).toContain("https://huggingface.co/api/models");
    expect(modelDownloadAllowed("https://hf-mirror.com/org/repo/resolve/main/m.gguf", "https://hf-mirror.com")).toBe(true);
    expect(modelDownloadAllowed("https://hf-mirror.com/org/repo/resolve/main/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://huggingface.co/org/repo/resolve/main/m.gguf", "https://hf-mirror.com")).toBe(true);
    expect(modelDownloadAllowed("https://hf-mirror.com.evil.com/m.gguf", "https://hf-mirror.com")).toBe(false);
  });
  it.each([
    ["unsloth/Qwen3-0.6B-GGUF", true],
    ["bartowski/Llama-3.2-1B-Instruct-GGUF", true],
    ["../etc", false],
    ["a/../b", false],
    ["owner", false],
    ["a/b/c", false],
    ["/abs/path", false],
    ["a/b?x=1", false],
    [42, false],
  ])("checks repository id %s", (id, ok) => expect(repoIdOk(id)).toBe(ok));
  it.each([
    ["Qwen3-0.6B-Q4_K_M.gguf", true],
    ["Q4_K_M/model-00001-of-00002.gguf", true],
    ["../model.gguf", false],
    ["/etc/model.gguf", false],
    ["a//b.gguf", false],
    ["a\\b.gguf", false],
    ["README.md", false],
  ])("checks repository file %s", (p, ok) => expect(repoPathOk(p)).toBe(ok));
  it("builds download links that stay on Hugging Face", () => {
    expect(resolveUrl("org/repo", "Q4_K_M/m 1.gguf")).toBe("https://huggingface.co/org/repo/resolve/main/Q4_K_M/m%201.gguf");
    expect(modelDownloadAllowed(resolveUrl("org/repo", "m.gguf"))).toBe(true);
  });
  it("makes short unique ids", () => {
    expect(modelIdFromName("Qwen3.5-9B-Q4_K_M.gguf", [])).toBe("qwen3.5-9b-q4-k-m");
    expect(modelIdFromName("a.gguf", ["a"])).toBe("a-2");
    expect(modelIdFromName("Big-Q4_K_M-00001-of-00003.gguf", [])).toBe("big-q4-k-m");
  });
  const run = { model: "/m.gguf", port: 1234, alias: "m", ctx: 8192, fast: true, mtp: false, draft: null };
  it.each([
    ["from the context when the model has no prediction layers", {}, "ngram-mod", undefined],
    ["with its own layers in the file", { mtp: true }, "draft-mtp,ngram-mod", undefined],
    ["with its own layers beside it", { draft: "/mtp.gguf" }, "draft-mtp,ngram-mod", "/mtp.gguf"],
    ["not at all when turned off", { fast: false, mtp: true, draft: "/mtp.gguf" }, undefined, undefined],
  ])("drafts %s", (_name, over, type, draft) => {
    const args = llamaArgs({ ...run, ...over });
    const after = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
    expect([after("--spec-type"), after("-md")]).toEqual([type, draft]);
  });
  it("loads the encoder beside the model, never with an embedding model", () => {
    expect(llamaArgs({ ...run, encoder: "/v.gguf" }).join(" ")).toContain("--mmproj /v.gguf");
    expect(llamaArgs(run)).not.toContain("--mmproj");
    expect(llamaArgs({ ...run, encoder: "/v.gguf", only: "embed" })).not.toContain("--mmproj");
  });
  it.each([["speak"], ["listen"], ["decide"]] as const)("starts a model that only does one job (%s) with its encoder and nothing to write ahead", (only) => {
    const args = llamaArgs({ ...run, mtp: true, encoder: "/v.gguf", only });
    expect([args.includes("--mmproj"), args.includes("--spec-type"), args.includes("--embeddings")]).toEqual([true, false, false]);
  });
  it("serves on loopback only", () => {
    const args = llamaArgs(run);
    expect(args[args.indexOf("--host") + 1]).toBe("127.0.0.1");
    expect(args).toContain("--jinja");
  });
  it("runs an embedding model for embeddings only, each input in one batch", () => {
    const args = llamaArgs({ ...run, mtp: true, only: "embed" });
    expect(args).toContain("--embeddings");
    expect([args[args.indexOf("-ub") + 1], args.includes("--spec-type"), args[args.indexOf("--host") + 1]]).toEqual(["8192", false, "127.0.0.1"]);
  });
});

describe("hardware", () => {
  it("reads the largest NVIDIA GPU", () => {
    expect(parseNvidiaSmi("NVIDIA GeForce RTX 3060, 12288\nNVIDIA GeForce RTX 4090, 24564\n")).toEqual({ name: "NVIDIA GeForce RTX 4090", vram: 24564 * 1024 * 1024, unified: false });
    expect(parseNvidiaSmi("")).toBeNull();
    expect(parseNvidiaSmi("command not found")).toBeNull();
  });

  it.each([
    ["the one with the most memory", "Radeon RX 7600|8573157376\r\nRadeon RX 7900 XTX|25753026560\r\n", "Radeon RX 7900 XTX"],
    ["none for a built-in one", "Intel(R) UHD Graphics 770|134217728\r\n", undefined],
    ["none when a driver says no figure", "Card|\r\nCard|0 0 0 128\r\n", undefined],
    ["none without an answer", "", undefined],
  ])("reads Windows's graphics cards: %s", (_name, out, want) => expect(parseWindowsCards(out)?.name).toBe(want));
});

describe("fit", () => {
  // [computer, file size in GB, level]
  it.each([
    ["16 GB Mac, 1.7B Q8", mac16, 2.2, "fits"],
    ["16 GB Mac, 8B Q4", mac16, 5.0, "fits"],
    ["16 GB Mac, 14B Q4", mac16, 9.0, "tight"],
    ["16 GB Mac, 30B Q4", mac16, 18.6, "too-big"],
    ["64 GB Mac, 30B Q4", mac64, 18.6, "fits"],
    ["8 GB PC, 4B Q4", pc8, 2.5, "fits"],
    ["8 GB PC, 6B Q4", pc8, 3.8, "tight"],
    ["8 GB PC, 8B Q4", pc8, 5.0, "too-big"],
    ["8 GB PC, 14B Q4", pc8, 9.0, "too-big"],
    ["12 GB GPU, 14B Q4", rtx, 9.0, "fits"],
    ["12 GB GPU + 32 GB, 30B Q4", rtx, 18.6, "tight"],
    ["12 GB GPU + 32 GB, 70B Q4", rtx, 42.5, "too-big"],
  ] as const)("%s", (_name, hw, size, level) => expect(fitOf({ size: size * GB }, hw).level).toBe(level));
  it("says what it measured against, and when the disk is short", () => {
    const f = fitOf({ size: 20 * GB }, { ...mac16, freeDisk: 10 * GB });
    expect(f).toMatchObject({ level: "too-big", memory: 16 * GiB, gpu: true, diskShort: true });
    expect(f.need).toBeGreaterThan(20 * GB);
    expect(fitOf({ size: 8 * GB }, rtx).memory).toBe(12 * GiB);
    expect(fitOf({ size: 1 * GB }, { ...pc8, freeDisk: null }).diskShort).toBe(false);
  });
});

describe("context", () => {
  // Qwen3.5 4B's header: 8 of its layers keep a cache, 2048 values a token each; and a model with a cache in 48 layers.
  const layers = (n: number, values: number, window: number | null = null) => Array.from({ length: n }, () => ({ values, window }));
  const small = { size: 3.03 * GB, info: { trained: 262_144, cache: layers(8, 2048) } };
  const wide = { size: 7.2 * GB, info: { trained: 131_072, cache: layers(48, 4096) } };
  it.each([
    ["all it may have when the cache is small", small, mac16, 65_536],
    ["more on a computer with plenty of memory", small, mac64, 131_072],
    ["what still fits beside a larger model", { ...wide, size: 3.5 * GB }, mac16, 24_576],
    ["what it was judged with when it is tight", { ...wide, size: 10 * GB }, mac16, 16_384],
    ["the least when it is too big anyway", { ...wide, size: 20 * GB }, mac16, 8192],
    ["never more than it was trained for", { ...small, info: { ...small.info, trained: 8192 } }, mac64, 8192],
    ["a usual size when its header can't be read", { size: 3 * GB, info: null }, mac64, 32_768],
  ] as const)("gives %s", (_name, weight, hw, ctx) => expect(contextFor(weight, hw)).toBe(ctx));
  it("counts a sliding window's layers up to their window, and MLX's cache at half precision", () => {
    const cache = layers(2, 1000, 4096);
    expect(cacheSize(cache, 65_536, 1)).toBe(2 * 1000 * 4096);
    expect(needFor({ ...wide, bytesPerValue: 2 }, 32_768)).toBeGreaterThan(needFor(wide, 32_768) * 1.3);
  });
  it("needs more memory the more context it has", () => {
    expect(needFor(wide, 65_536) - needFor(wide, 16_384)).toBe(cacheSize(wide.info.cache, 65_536) - cacheSize(wide.info.cache, 16_384));
  });
});

describe("image encoders", () => {
  const f = (path: string, size = 1) => ({ path, size });
  it.each<[string, { path: string; size: number }[], string | undefined, string | null]>([
    ["F16 before the others", [f("mmproj-F32.gguf", 4), f("mmproj-BF16.gguf", 2), f("mmproj-F16.gguf", 2), f("M-Q4_K_M.gguf", 9)], undefined, "mmproj-F16.gguf"],
    ["a name with the word inside", [f("M.mmproj-Q8_0.gguf")], undefined, "M.mmproj-Q8_0.gguf"],
    ["the model's own folder first", [f("big/mmproj-F16.gguf", 3), f("small/mmproj-Q8_0.gguf")], "small/S-Q4_K_M.gguf", "small/mmproj-Q8_0.gguf"],
    ["none in a text model's repository", [f("M-Q4_K_M.gguf"), f("M.imatrix.gguf"), f("mtp-M-Q8_0.gguf")], undefined, null],
    ["never a path out of the repository", [f("../mmproj-F16.gguf")], undefined, null],
  ])("picks %s", (_name, files, model, want) => expect(encoderFile(files, model)?.path ?? null).toBe(want));
  it("saves each repository's under its own name, and never lists one as a model", () => {
    const names = ["a/M-GGUF", "b/M-GGUF"].map((r) => encoderFileName(r, "mmproj-F16.gguf"));
    expect(names).toEqual(["a--M-GGUF.mmproj-F16.gguf", "b--M-GGUF.mmproj-F16.gguf"]);
    expect(names.every(notAModel)).toBe(true);
  });
});

describe("draft models", () => {
  const gguf = (path: string, size: number) => ({ path, size });
  it("finds the model's own prediction layers, Q8_0 first, and never lists one as a model", () => {
    const files = [gguf("M-Q4_K_M.gguf", 10), gguf("mtp-M-BF16.gguf", 4), gguf("MTP/mtp-M-Q8_0.gguf", 2), gguf("mtp-M-Q4_0.gguf", 1), gguf("eagle3-M-Q8_0.gguf", 1), gguf("dflash-M-Q8_0.gguf", 1)];
    expect(draftFile(files)?.path).toBe("MTP/mtp-M-Q8_0.gguf");
    expect(draftFile(files.slice(0, 1))).toBeNull();
    expect(groupQuants(files).map((q) => q.files[0].path)).toEqual(["M-Q4_K_M.gguf"]);
  });
});

describe("MLX models", () => {
  it.each([
    ["model-00001-of-00002.safetensors", true],
    ["config.json", true],
    ["chat_template.jinja", true],
    ["modeling_x.py", false],
    ["sub/model.safetensors", false],
    ["../config.json", false],
    [".gitattributes", false],
    [7, false],
  ])("takes %s: %s", (p, ok) => expect(mlxFileOk(p)).toBe(ok));
  it("lists a complete model's files only", () => {
    const file = (path: string, size = 1) => ({ type: "file", path, size, lfs: { size } });
    expect(mlxFiles([file("config.json"), file("model.safetensors", 9), file("run.py")])).toEqual([{ path: "config.json", size: 1 }, { path: "model.safetensors", size: 9 }]);
    expect(mlxFiles([file("config.json"), file("M-Q4_K_M.gguf")])).toEqual([]);
    expect(mlxFiles({ error: "x" })).toEqual([]);
  });
  it("reads the context's cost from the config, one level down for models that read images", () => {
    const text = { num_attention_heads: 8, num_key_value_heads: 2, head_dim: 100, num_hidden_layers: 4, max_position_embeddings: 4096, layer_types: ["linear_attention", "sliding_attention", "full_attention", "linear_attention"], sliding_window: 512 };
    expect(mlxInfo({ model_type: "x", text_config: text })).toEqual({ arch: "x", trained: 4096, mtp: false, cache: [{ values: 400, window: 512 }, { values: 400, window: null }] });
    expect(mlxInfo({ model_type: "y", num_attention_heads: 4, hidden_size: 400, num_hidden_layers: 2 })?.cache).toEqual(layersOf(2, 800));
    expect(mlxInfo({})).toBeNull();
  });
  const layersOf = (n: number, values: number) => Array.from({ length: n }, () => ({ values, window: null }));
  it.each([
    ["darwin", "arm64", "23.0.0", true],
    ["darwin", "arm64", "22.6.0", false],
    ["darwin", "x64", "24.0.0", false],
    ["linux", "arm64", "24.0.0", false],
  ])("runs on %s %s %s: %s", (platform, arch, release, ok) => expect(mlxSupported(platform, arch, release)).toBe(ok));
  it("serves on loopback to no web page", () => {
    const args = mlxArgs({ model: "/m", port: 1, ctx: 4096 });
    expect(args[args.indexOf("--host") + 1]).toBe("127.0.0.1");
    expect(args[args.indexOf("--allowed-origins") + 1]).not.toBe("*");
    expect(args).not.toContain("--trust-remote-code");
    // With its prompts kept on disk only the program changes: what it may do stays the same.
    const kept = mlxArgs({ model: "/m", port: 1, ctx: 4096, disk: true });
    expect([kept.slice(0, 2), kept.slice(kept.indexOf("--model"))]).toEqual([["-I", "-c"], args.slice(args.indexOf("--model"))]);
  });
});

describe("quantizations", () => {
  it.each([
    ["Qwen3-0.6B-Q4_K_M.gguf", "Q4_K_M"],
    ["Qwen3-0.6B-UD-Q4_K_XL.gguf", "Q4_K_XL"],
    ["model.IQ4_XS.gguf", "IQ4_XS"],
    ["Q8_0/Model-Q8_0-00001-of-00002.gguf", "Q8_0"],
    ["gpt-oss-20b-MXFP4.gguf", "MXFP4"],
    ["Qwen3-0.6B-BF16.gguf", "BF16"],
    ["model-q5_k_m.gguf", "Q5_K_M"],
    ["mystery.gguf", null],
  ])("reads %s", (file, quant) => expect(quantOf(file)).toBe(quant));

  const tree = [
    { path: "M-Q2_K.gguf", size: 1.0 * GB },
    { path: "M-Q4_K_M.gguf", size: 2.0 * GB },
    { path: "M-Q8_0.gguf", size: 3.5 * GB },
    { path: "M-BF16.gguf", size: 7 * GB },
    { path: "mmproj-M-F16.gguf", size: 0.5 * GB },
    { path: "M.mmproj-Q8_0.gguf", size: 0.6 * GB },
    { path: "M.imatrix.gguf", size: 0.01 * GB },
    { path: "Big/M-Q6_K-00002-of-00002.gguf", size: 2 * GB },
    { path: "Big/M-Q6_K-00001-of-00002.gguf", size: 2 * GB },
    { path: "Half-Q5_K_M-00001-of-00002.gguf", size: 2 * GB },
  ];
  it("groups split files, drops the projector and incomplete splits", () => {
    const q = groupQuants(tree);
    expect(q.map((x) => x.quant)).toEqual(["Q2_K", "Q4_K_M", "Q8_0", "Q6_K", "BF16"]);
    const six = q.find((x) => x.quant === "Q6_K")!;
    expect(six.files.map((f) => f.path)).toEqual(["Big/M-Q6_K-00001-of-00002.gguf", "Big/M-Q6_K-00002-of-00002.gguf"]);
    expect(six.size).toBe(4 * GB);
  });
  it("picks Q8 for a small model with room, Q4_K_M when it is tighter, the smallest when nothing fits", () => {
    const q = groupQuants(tree);
    expect(pickQuant(q, mac16)?.quant).toBe("Q8_0");
    expect(pickQuant(q, pc8)?.quant).toBe("Q4_K_M");
    const tiny: Hardware = { ...pc8, memory: 2 * GiB };
    expect(pickQuant(q, tiny)?.quant).toBe("Q2_K");
    const only = groupQuants([{ path: "M-F16.gguf", size: 1 * GB }]);
    expect(pickQuant(only, mac16)?.quant).toBe("F16");
    expect(pickQuant([], mac16)).toBeNull();
  });
  it("falls back to the best quantization that fits when Q4_K_M doesn't", () => {
    const q = groupQuants([
      { path: "M-Q3_K_M.gguf", size: 7 * GB },
      { path: "M-IQ4_XS.gguf", size: 7.5 * GB },
      { path: "M-Q4_K_M.gguf", size: 8.5 * GB },
    ]);
    expect(pickQuant(q, mac16)?.quant).toBe("IQ4_XS");
  });
});

describe("Hugging Face answers", () => {
  it("keeps chat models with valid ids", () => {
    const r = parseSearch([
      { id: "unsloth/Qwen3-0.6B-GGUF", downloads: 10, likes: 2, gated: false, gguf: { total: 751632384 }, pipeline_tag: "text-generation", lastModified: "2026-01-01T00:00:00Z" },
      { id: "x/asr-GGUF", pipeline_tag: "automatic-speech-recognition" },
      { id: "Qwen/Qwen3-Embedding-0.6B-GGUF", tags: ["gguf", "license:apache-2.0", "feature-extraction"] },
      { id: "../bad" },
      { id: "g/Gated-GGUF", gated: "manual" },
      "junk",
    ]);
    expect(r).toEqual([
      { repo: "unsloth/Qwen3-0.6B-GGUF", downloads: 10, likes: 2, gated: false, params: 751632384, updated: "2026-01-01T00:00:00Z" },
      { repo: "g/Gated-GGUF", downloads: 0, likes: 0, gated: true, params: null, updated: null },
    ]);
    expect(parseSearch({ error: "x" })).toEqual([]);
  });
  it("reads file sizes from the LFS pointer", () => {
    expect(
      parseTree([
        { type: "file", path: "a-Q4_K_M.gguf", size: 135, lfs: { size: 2000 } },
        { type: "file", path: "README.md", size: 10 },
        { type: "directory", path: "Q8_0" },
        { type: "file", path: "../x.gguf", size: 5 },
      ]),
    ).toEqual([{ path: "a-Q4_K_M.gguf", size: 2000 }]);
  });
  it.each([
    [401, "gated"],
    [403, "gated"],
    [404, "missing"],
    [429, "limited"],
    [500, "other"],
  ] as const)("names status %i", (status, problem) => expect(httpProblem(status)).toBe(problem));
});

describe("suggestions", () => {
  it("recommends what fits and tops the largest", () => {
    const s = suggestions(mac16);
    expect(s.filter((x) => x.recommended).map((x) => x.name)).toEqual(["Qwen3.5 2B", "Qwen3.5 4B", "Qwen3.5 9B", "Gemma 4 12B"]);
    expect(s.find((x) => x.top)?.name).toBe("Qwen3.5 9B");
    expect(s.find((x) => x.name === "Qwen4 35B A3B")?.fit.level).toBe("too-big");
    expect(suggestions(mac64).find((x) => x.top)?.name).toBe("Qwen4 35B A3B");
    expect(suggestions({ ...pc8, memory: 1 * GiB }).some((x) => x.top)).toBe(false);
  });

  // Only this Mac's kind was tried for real; these are other computers by their figures.
  const pc = (memory: number, vram: number | null = null, freeDisk: number | null = null): Hardware => ({ ...pc8, memory: memory * GiB, gpu: vram === null ? null : cardOf("Card", vram * GiB), freeDisk });
  it.each<[string, Hardware, string | undefined, string?]>([
    ["8 GB, no graphics card", pc(8), "Qwen3.5 4B", "Q4_K_M"],
    ["6 GB, no graphics card", pc(6), "Qwen3.5 2B", "Q4_K_M"],
    ["16 GB, no graphics card: the size that isn't slow", pc(16), "Qwen3.5 4B", "Q4_K_M"],
    ["36 GB, no graphics card: large, and quick for its size", pc(36), "gpt-oss 20B"],
    ["48 GB, no graphics card", pc(48), "Qwen3.6 35B A3B"],
    ["64 GB, no graphics card", pc(64), "Qwen4 35B A3B"],
    ["a card for games", pc(32, 12), "Qwen3.5 9B", "Q4_K_M"],
    ["a large card", pc(64, 24), "Qwen3.8 27B"],
    ["a card too small for any, with much memory", pc(36, 3), "gpt-oss 20B"],
    ["a built-in card with a little memory set aside", pc(16, 0.5), "Qwen3.5 4B", "Q4_K_M"],
    ["a nearly full disk: the best that can be stored", pc(36, null, 5 * GB), "Qwen3.5 4B", "Q4_K_M"],
    ["a full disk", pc(36, null, 1 * GB), undefined],
    ["too little memory", pc(2), undefined],
  ])("tops what runs well on %s", (_name, hw, name, quant) => {
    const top = suggestions(hw).find((x) => x.top);
    expect(top?.name).toBe(name);
    if (quant) expect(top?.quant).toBe(quant);
  });

  it("judges a served list the same way, so a newer model tops it where it fits", () => {
    const served = { updated: "2027-01-05", models: [...BUNDLED_CATALOG.models, { repo: "acme/Next-10B-GGUF", name: "Next 10B", rank: 9, sizes: { Q4_K_M: 6.1 }, added: "2027-01-05" }] };
    expect(suggestions(mac16, served).find((x) => x.top)?.name).toBe("Next 10B");
    expect(suggestions(pc8, served).find((x) => x.name === "Next 10B")?.recommended).toBe(false);
  });
});

describe("chosen context", () => {
  const w = (trained: number) => ({ size: 5 * GB, info: { arch: "qwen3", trained, mtp: false, cache: Array.from({ length: 32 }, () => ({ values: 2048, window: null })) } });
  it.each([
    [0, 262_144, "automatic: whatever contextFor picks"],
    [8192, 262_144, 8192],
    [131_072, 262_144, 131_072],
    [262_144, 32_768, 32_768],
  ] as const)("chosen %i with a model trained for %i", (chosen, trained, want) => {
    expect(chosenContext(w(trained), mac16, chosen)).toBe(want === "automatic: whatever contextFor picks" ? contextFor(w(trained), mac16) : want);
  });
  it("offers automatic first", () => expect(CONTEXT_CHOICES[0]).toBe(0));
});

describe("download machine", () => {
  const run = (events: DownloadEvent[], from: DownloadState = IDLE) => events.reduce(transition, from);
  it("goes from preparing to downloading to idle", () => {
    const s = run([
      { type: "start", id: 1, label: "Qwen3-0.6B" },
      { type: "resolved", id: 1, label: "Qwen3-0.6B", quant: "Q8_0", total: 100 },
      { type: "progress", id: 1, done: 40 },
    ]);
    expect(s).toEqual({ status: "downloading", id: 1, label: "Qwen3-0.6B", quant: "Q8_0", done: 40, total: 100 });
    expect(busy(s)).toBe(true);
    expect(transition(s, { type: "finished", id: 1 })).toBe(IDLE);
  });
  it("runs one at a time: a second start leaves the first", () => {
    const s = run([{ type: "start", id: 1, label: "a" }]);
    expect(transition(s, { type: "start", id: 2, label: "b" })).toBe(s);
  });
  it("cancel goes idle, and the cancelled one's late results are ignored", () => {
    const s = run([{ type: "start", id: 1, label: "a" }, { type: "resolved", id: 1, label: "a", quant: null, total: 9 }, { type: "cancel" }]);
    expect(s).toBe(IDLE);
    expect(run([{ type: "failed", id: 1, error: "aborted" }, { type: "progress", id: 1, done: 5 }, { type: "finished", id: 1 }], s)).toBe(IDLE);
  });
  it("keeps a failure until dismissed or the next download", () => {
    const s = run([{ type: "start", id: 1, label: "a" }, { type: "failed", id: 1, error: "nope" }]);
    expect(s).toEqual({ status: "failed", id: 1, label: "a", error: "nope" });
    expect(busy(s)).toBe(false);
    expect(transition(s, { type: "dismiss" })).toBe(IDLE);
    expect(transition(s, { type: "start", id: 2, label: "b" })).toMatchObject({ status: "preparing", id: 2 });
  });
  it("ignores a stale download's events while another runs", () => {
    const s = run([{ type: "start", id: 2, label: "b" }]);
    expect(run([{ type: "resolved", id: 1, label: "a", quant: null, total: 1 }, { type: "failed", id: 1, error: "x" }], s)).toBe(s);
  });
});

describe("updates", () => {
  it("builds the per-platform https feed address", () => {
    expect(updateFeedUrl("https://u.example.com/desktop/", "darwin", "arm64", "0.2.0")).toEqual({
      count: "https://u.example.com/desktop/darwin-arm64/count",
      notes: "https://u.example.com/desktop/darwin-arm64/notes.json?v=0.2.0",
      catalog: "https://u.example.com/desktop/local-models.json",
    });
    expect(updateFeedUrl("https://u.example.com/d", "win32", "x64", "1")).toEqual({ count: "https://u.example.com/d/win32-x64/count", notes: "https://u.example.com/d/win32-x64/notes.json?v=1", catalog: "https://u.example.com/d/local-models.json" });
    expect(updateFeedUrl("https://u.example.com/d", "linux", "arm64", "1")).toEqual({ count: "https://u.example.com/d/linux-arm64/count", notes: "https://u.example.com/d/linux-arm64/notes.json?v=1", catalog: "https://u.example.com/d/local-models.json" });
    expect(updateFeedUrl("http://u.example.com/d", "darwin", "arm64", "1")).toBeNull();
    expect(updateFeedUrl(null, "darwin", "arm64", "1")).toBeNull();
    expect(updateFeedUrl("not a url", "darwin", "arm64", "1")).toBeNull();
  });
});

describe("a model working, for keeping the computer awake", () => {
  const ready = (active: number) => ({ status: "ready" as const, attempt: 1, need: 1, active, usedAt: 0 });
  it.each([
    ["nothing loaded", {}, false],
    ["a model loading", { a: { status: "loading" as const, attempt: 1, need: 1, active: 0, usedAt: 0 } }, true],
    ["a model answering", { a: ready(1) }, true],
    ["a loaded model doing nothing", { a: ready(0) }, false],
    ["a model stopping", { a: { status: "stopping" as const, attempt: 1, need: 1 } }, false],
  ])("%s", (_name, runs, want) => expect(working(runs)).toBe(want));
});

describe("residentEnv", () => {
  it("keeps the model in the GPU's memory for as long as it stays loaded", () => {
    expect(residentEnv(30)).toEqual({ GGML_METAL_RESIDENCY_KEEP_ALIVE_S: "1800" });
    // Never unloaded for being idle: still a number the engine reads.
    expect(Number(residentEnv(0).GGML_METAL_RESIDENCY_KEEP_ALIVE_S)).toBeGreaterThan(3600);
  });
});
