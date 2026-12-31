/**
 * Importing Safetensors weights: which files are taken, the sizes and the disk check (local-convert-rules.ts), and the
 * lifecycle (local-convert-machine.ts), as tables.
 */

import { describe, expect, it } from "vitest";

import pin from "../llama-convert.json";
import server from "../llama-server.json";
import { IDLE, busy, overall, preview, transition, view, type ImportEvent, type ImportState, type Source } from "./local-convert-machine";
import { convertCommand, dataFile, repoFromLink, importSizes, paramsFromApi, paramsOf, progressOf, quantOk, quantizeCommand, resultName, sourceFiles, unsupported } from "./local-convert-rules";
import type { Hardware } from "./local-rules";

const GB = 1e9;
const MAC: Hardware = { platform: "darwin", arch: "arm64", memory: 16 * GB, cpus: 10, gpu: { name: "Apple GPU", vram: 16 * GB, unified: true }, freeDisk: 200 * GB };

describe("the files taken from a repository or folder", () => {
  it.each([
    ["model.safetensors", true],
    ["model-00001-of-00002.safetensors", true],
    ["model.safetensors.index.json", true],
    ["config.json", true],
    ["tokenizer.json", true],
    ["tokenizer.model", true],
    ["merges.txt", true],
    ["chat_template.jinja", true],
    ["modeling_custom.py", false],
    ["pytorch_model.bin", false],
    ["sub/model.safetensors", false],
    ["../config.json", false],
    [".hidden.safetensors", false],
    ["README.md", false],
  ])("%s → %s", (name, want) => expect(dataFile(name)).toBe(want));

  it.each([
    ["safetensors with a config", [["model.safetensors", 10], ["config.json", 1], ["tokenizer.json", 2], ["modeling.py", 3], ["README.md", 1]], { weights: 10, files: ["model.safetensors", "config.json", "tokenizer.json"] }],
    ["only pickled weights", [["pytorch_model.bin", 10], ["config.json", 1]], { error: "pickled" }],
    ["no config", [["model.safetensors", 10]], { error: "no-config" }],
    ["already GGUF", [["model-Q4_K_M.gguf", 10]], { error: "gguf" }],
    ["nothing", [["README.md", 1]], { error: "no-weights" }],
    ["weights only in a subfolder", [["onnx/model.safetensors", 10], ["config.json", 1]], { error: "no-weights" }],
  ])("%s", (_name, files, want) => {
    const got = sourceFiles((files as [string, number][]).map(([p, size]) => ({ path: p, size })));
    expect("error" in got ? got : { weights: got.weights, files: got.files.map((f) => f.path) }).toEqual(want);
  });
});

describe("the size of the weights", () => {
  it("counts every tensor in a Safetensors header and skips its metadata", () => {
    expect(paramsOf({ __metadata__: { format: "pt" }, "a.weight": { dtype: "BF16", shape: [4, 8], data_offsets: [0, 64] }, b: { dtype: "F32", shape: [3], data_offsets: [64, 76] } })).toBe(35);
    expect(paramsOf({ x: { dtype: "WHAT", shape: [9] } })).toBe(0);
    expect(paramsOf(null)).toBe(0);
  });

  it("reads Hugging Face's count", () => {
    expect(paramsFromApi({ safetensors: { parameters: { BF16: 1234 }, total: 1234 } })).toBe(1234);
    expect(paramsFromApi({})).toBe(0);
  });

  it.each([
    // 4B weights from Hugging Face at Q4_K_M: 8 GB download, 8 GB converted, about 2.4 GB made, all side by side.
    ["Q4_K_M", 4e9, 8e9, { converted: 8e9, result: 2.425e9, disk: 8e9 + 8e9 + 2.425e9 + GB }],
    ["F16", 4e9, 0, { converted: 8e9, result: 8e9, disk: 8e9 + GB }],
    ["Q8_0", 1e9, 0, { converted: 2e9, result: 1.0625e9, disk: 2e9 + 1.0625e9 + GB }],
  ] as const)("%s", (quant, params, download, want) => expect(importSizes(params, quant, download)).toMatchObject(want));
});

describe("names, progress and commands", () => {
  it.each([
    ["Qwen/Qwen3.5-4B", "Q4_K_M", "Qwen3.5-4B-Q4_K_M.gguf"],
    ["/Users/me/models/my fine-tune/", "Q8_0", "my-fine-tune-Q8_0.gguf"],
    ["C:\\models\\..\\x", "F16", "x-F16.gguf"],
    ["/", "Q4_K_M", "model-Q4_K_M.gguf"],
  ] as const)("%s at %s → %s", (src, q, want) => expect(resultName(src, q)).toBe(want));

  it.each([
    ["Writing:  45%|████▌     | 1.20G/2.67G [00:10<00:12, 120Mbyte/s]", 0.45],
    ["Writing: 100%|██████████| 2.67G/2.67G", 1],
    ["[  12/ 291]                    blk.0.attn_q.weight - [ 2048,  2048,     1,     1], type =    f16, converting to q4_K", 12 / 291],
    ["INFO:hf-to-gguf:Loading model: x", null],
  ])("%s", (line, want) => expect(progressOf(line)).toBe(want));

  it("runs the pinned converter through uv with the release's requirements, and llama-quantize", () => {
    expect(convertCommand({ uv: "/bin/uv", tree: "/w/llama.cpp-b1", source: "/w/src", out: "/w/c.gguf", quant: "Q4_K_M" })).toEqual({
      file: "/bin/uv",
      args: ["run", "--no-project", "--python", "3.12", "--with-requirements", "/w/llama.cpp-b1/requirements/requirements-convert_hf_to_gguf.txt", "python", "/w/llama.cpp-b1/convert_hf_to_gguf.py", "/w/src", "--outfile", "/w/c.gguf", "--outtype", "auto"],
    });
    expect(convertCommand({ uv: "uv", tree: "C:\\w\\t", source: "s", out: "o", quant: "F16" }).args).toContain("C:\\w\\t\\convert_hf_to_gguf.py");
    expect(convertCommand({ uv: "uv", tree: "t", source: "s", out: "o", quant: "F16" }).args.slice(-2)).toEqual(["--outtype", "f16"]);
    expect(quantizeCommand({ quantize: "q", input: "a", out: "b", quant: "Q6_K" })).toEqual({ file: "q", args: ["a", "b", "Q6_K"] });
    expect(quantOk("q4_k_m")).toBe(true);
    expect(quantOk("Q2_K")).toBe(false);
    expect(unsupported("NotImplementedError: Architecture 'FooForCausalLM' not supported!")).toBe(true);
  });

  it("pins the converter from the same llama.cpp build the app bundles", () => {
    expect(pin.build).toBe(server.build);
    expect(pin.url).toBe(`https://github.com/ggml-org/llama.cpp/archive/refs/tags/${server.build}.tar.gz`);
    expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the import's lifecycle", () => {
  const SRC: Source = { source: "Qwen/Qwen3.5-4B", remote: true };
  const play = (events: ImportEvent[], from: ImportState = IDLE) => events.reduce(transition, from);
  const checked = (hw: Hardware = MAC, params = 4e9) => play([{ type: "check", attempt: 1, source: SRC, quant: "Q4_K_M" }, { type: "checked", attempt: 1, params, download: 8e9, hw }]);

  it("shows the sizes and fit once the source is read, and the quantization can change before it starts", () => {
    const s = checked();
    expect(preview(s)).toMatchObject({ result: 2.425e9, diskShort: false, fit: { level: "fits" } });
    const q8 = transition(s, { type: "quant", quant: "Q8_0" });
    expect(preview(q8)?.result).toBe(4.25e9);
    expect(transition(q8, { type: "start", attempt: 1 }).status).toBe("working");
  });

  it("goes through every step to done, with progress", () => {
    const s = play([{ type: "start", attempt: 1 }, { type: "step", attempt: 1, step: "download" }, { type: "progress", attempt: 1, value: 0.5 }], checked());
    expect(s).toMatchObject({ status: "working", step: "download", progress: 0.5 });
    expect(overall(s)).toBeCloseTo(0.21);
    expect(busy(s)).toBe(true);
    const done = play([{ type: "step", attempt: 1, step: "quantize" }, { type: "done", attempt: 1, file: "/m/x.gguf", size: 2e9 }], s);
    expect(done).toEqual({ status: "done", attempt: 1, file: "/m/x.gguf", size: 2e9 });
    expect(overall(done)).toBe(1);
  });

  it("refuses to start without the disk space, even if a caller tries", () => {
    const s = checked({ ...MAC, freeDisk: 10 * GB });
    expect(transition(s, { type: "start", attempt: 1 })).toEqual({ status: "failed", attempt: 1, error: "disk", detail: "" });
  });

  it("shows a model that may not fit but lets it start", () => {
    const s = checked({ ...MAC, memory: 8 * GB, gpu: { name: "Apple GPU", vram: 8 * GB, unified: true } }, 30e9);
    expect(preview(s)?.fit.level).toBe("too-big");
    expect(transition(s, { type: "start", attempt: 1 }).status).toBe("working");
  });

  it("ignores results of an earlier attempt and a second start", () => {
    const s = play([{ type: "start", attempt: 1 }], checked());
    expect(transition(s, { type: "done", attempt: 0, file: "x", size: 1 })).toBe(s);
    expect(transition(s, { type: "progress", attempt: 2, value: 0.9 })).toBe(s);
    expect(transition(s, { type: "check", attempt: 2, source: SRC, quant: "F16" })).toBe(s);
    expect(transition(s, { type: "start", attempt: 1 })).toBe(s);
  });

  it.each<[string, ImportEvent[], ImportState["status"]]>([
    ["a source that can't be read", [{ type: "check", attempt: 3, source: SRC, quant: "Q4_K_M" }, { type: "failed", attempt: 3, error: "source", detail: "pickled" }], "failed"],
    ["a failure while working", [{ type: "start", attempt: 1 }, { type: "failed", attempt: 1, error: "convert" }], "failed"],
    ["cancel while working", [{ type: "start", attempt: 1 }, { type: "cancel" }], "idle"],
    ["cancel while checking", [{ type: "cancel" }, { type: "check", attempt: 4, source: SRC, quant: "Q4_K_M" }, { type: "cancel" }], "idle"],
    ["a late result after cancel", [{ type: "start", attempt: 1 }, { type: "cancel" }, { type: "done", attempt: 1, file: "x", size: 1 }], "idle"],
    ["a new import after a failure", [{ type: "start", attempt: 1 }, { type: "failed", attempt: 1, error: "quantize" }, { type: "check", attempt: 2, source: SRC, quant: "Q4_K_M" }], "checking"],
    ["no weights counted", [{ type: "quant", quant: "Q4_K_M" }], "checked"],
  ])("%s → %s", (_name, events, want) => expect(play(events, checked()).status).toBe(want));

  it("can't start with no weights counted", () => {
    expect(transition(checked(MAC, 0), { type: "start", attempt: 1 })).toMatchObject({ status: "failed", error: "source" });
  });
});

describe("what the window is shown", () => {
  const FOLDER: Source = { source: "/Users/me/models/my-tune", remote: false };
  const checkedFolder = (freeDisk: number) => [{ type: "check", attempt: 1, source: FOLDER, quant: "Q4_K_M" }, { type: "checked", attempt: 1, params: 1e9, download: 0, hw: { ...MAC, freeDisk } }].reduce((s, e) => transition(s, e as ImportEvent), IDLE);

  it("names a folder by its last part and a finished file by its name, never a path", () => {
    const v = view(checkedFolder(200 * GB), true);
    expect(v).toMatchObject({ status: "checked", source: "my-tune", remote: false, quants: ["Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0", "Q3_K_M", "F16"], uv: true });
    expect(JSON.stringify(v)).not.toContain("/Users/me");
    expect(view({ status: "done", attempt: 1, file: "/Users/me/data/models/my-tune-Q4_K_M.gguf", size: 7 }, true)).toEqual({ status: "done", name: "my-tune-Q4_K_M.gguf", size: 7 });
  });

  it("marks the fit short of disk by what the whole import needs, not only the finished file", () => {
    // 1B weights: a 0.6 GB result fits in 2.5 GB, but the 2 GB conversion beside it doesn't.
    const v = view(checkedFolder(2.5 * GB), false);
    expect(v).toMatchObject({ status: "checked", diskShort: true, uv: false, fit: { diskShort: true } });
  });
});

describe("a repository named by the page", () => {
  const HF = "https://huggingface.co";
  it.each([
    ["Qwen/Qwen3.5-4B", "Qwen/Qwen3.5-4B"],
    ["  Qwen/Qwen3.5-4B  ", "Qwen/Qwen3.5-4B"],
    ["https://huggingface.co/Qwen/Qwen3.5-4B", "Qwen/Qwen3.5-4B"],
    ["https://hf.co/Qwen/Qwen3.5-4B/", "Qwen/Qwen3.5-4B"],
    ["https://huggingface.co/Qwen/Qwen3.5-4B/tree/main", null],
    ["https://evil.example/Qwen/Qwen3.5-4B", null],
    ["../../etc", null],
    ["/Users/me/models", null],
    ["a/../b", null],
  ])("%s → %s", (raw, want) => expect(repoFromLink(raw, HF)).toBe(want));
});
