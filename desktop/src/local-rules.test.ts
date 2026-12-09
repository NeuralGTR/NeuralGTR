import { describe, expect, it } from "vitest";

import { IDLE, busy, transition, type DownloadEvent, type DownloadState } from "./local-download-machine";
import {
  fitOf,
  groupQuants,
  httpProblem,
  llamaArgs,
  modelDownloadAllowed,
  modelIdFromName,
  parseNvidiaSmi,
  parseSearch,
  parseTree,
  pickQuant,
  quantOf,
  repoIdOk,
  repoPathOk,
  resolveUrl,
  suggestions,
  type Hardware,
} from "./local-rules";
import { updateFeedUrl } from "./policy";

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
  it("serves on loopback only", () => {
    const args = llamaArgs({ model: "/m.gguf", port: 1234, alias: "m", ctx: 8192 });
    expect(args[args.indexOf("--host") + 1]).toBe("127.0.0.1");
    expect(args).toContain("--jinja");
  });
});

describe("hardware", () => {
  it("reads the largest NVIDIA GPU", () => {
    expect(parseNvidiaSmi("NVIDIA GeForce RTX 3060, 12288\nNVIDIA GeForce RTX 4090, 24564\n")).toEqual({ name: "NVIDIA GeForce RTX 4090", vram: 24564 * 1024 * 1024, unified: false });
    expect(parseNvidiaSmi("")).toBeNull();
    expect(parseNvidiaSmi("command not found")).toBeNull();
  });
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
  ] as const)("%s", (_name, hw, size, level) => expect(fitOf(size * GB, hw).level).toBe(level));
  it("says what it measured against, and when the disk is short", () => {
    const f = fitOf(20 * GB, { ...mac16, freeDisk: 10 * GB });
    expect(f).toMatchObject({ level: "too-big", memory: 16 * GiB, gpu: true, diskShort: true });
    expect(f.need).toBeGreaterThan(20 * GB);
    expect(fitOf(9 * GB, rtx).memory).toBe(12 * GiB);
    expect(fitOf(1 * GB, { ...pc8, freeDisk: null }).diskShort).toBe(false);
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
    expect(s.filter((x) => x.recommended).map((x) => x.name)).toEqual(["Qwen3 1.7B", "Qwen3 4B Instruct", "Qwen3 8B"]);
    expect(s.find((x) => x.top)?.name).toBe("Qwen3 8B");
    expect(s.find((x) => x.name === "Qwen3 30B A3B Instruct")?.fit.level).toBe("too-big");
    expect(suggestions(mac64).find((x) => x.top)?.name).toBe("Qwen3 30B A3B Instruct");
    expect(suggestions({ ...pc8, memory: 1 * GiB }).some((x) => x.top)).toBe(false);
  });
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
      latest: "https://u.example.com/desktop/darwin-arm64/latest.json",
      squirrel: "https://u.example.com/desktop/darwin-arm64/RELEASES.json?v=0.2.0",
    });
    expect(updateFeedUrl("https://u.example.com/d", "win32", "x64", "1")).toEqual({ latest: "https://u.example.com/d/win32-x64/latest.json", squirrel: "https://u.example.com/d/win32-x64" });
    expect(updateFeedUrl("https://u.example.com/d", "linux", "arm64", "1")).toEqual({ latest: "https://u.example.com/d/linux-arm64/latest.json", squirrel: null });
    expect(updateFeedUrl("http://u.example.com/d", "darwin", "arm64", "1")).toBeNull();
    expect(updateFeedUrl(null, "darwin", "arm64", "1")).toBeNull();
    expect(updateFeedUrl("not a url", "darwin", "arm64", "1")).toBeNull();
  });
});
