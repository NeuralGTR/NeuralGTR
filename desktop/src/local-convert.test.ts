/**
 * The import driver (local-convert.ts) end to end on this computer, with stand-ins for `uv` (which would run llama.cpp's
 * converter) and `llama-quantize`: a folder of Safetensors weights becomes a GGUF in the models folder, progress is
 * reported, a failure or a stop leaves nothing behind, and a converter download that doesn't match the pin is refused.
 */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import pin from "../llama-convert.json";
import { ImportFailure, readSource, runImport } from "./local-convert";
import type { ImportEvent } from "./local-convert-machine";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "ngtr-import-"));

/** A Safetensors file with one F16 tensor of `rows` × 4. */
function safetensors(file: string, rows: number) {
  const header = Buffer.from(JSON.stringify({ __metadata__: { format: "pt" }, "w.weight": { dtype: "F16", shape: [rows, 4], data_offsets: [0, rows * 8] } }));
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(header.length));
  writeFileSync(file, Buffer.concat([len, header, Buffer.alloc(rows * 8)]));
}

/** A program standing in for another, written in Node. */
function program(dir: string, name: string, body: string) {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

// The stand-in `uv`: checks it was asked to run the pinned converter offline, then writes the --outfile with progress.
const FAKE_UV = `
const a = process.argv.slice(2);
const out = a[a.indexOf("--outfile") + 1];
const src = a[a.indexOf("python") + 2];
if (!a[a.indexOf("python") + 1].endsWith("convert_hf_to_gguf.py") || process.env.HF_HUB_OFFLINE !== "1") process.exit(9);
if (require("fs").existsSync(require("path").join(src, "UNSUPPORTED"))) { console.error("NotImplementedError: Architecture 'FooForCausalLM' not supported!"); process.exit(1); }
if (require("fs").existsSync(require("path").join(src, "SLOW"))) { setTimeout(() => {}, 60000); return; }
process.stderr.write("Writing:  50%|█████     | 1/2\\rWriting: 100%|██████████| 2/2\\n");
require("fs").writeFileSync(out, "GGUF-f16");
`;
const FAKE_QUANTIZE = `
const [input, out, quant] = process.argv.slice(2);
console.log("[   1/   2] a"); console.log("[   2/   2] b");
require("fs").writeFileSync(out, require("fs").readFileSync(input, "utf8").replace("f16", quant));
`;

afterEach(() => vi.unstubAllGlobals());

const win = process.platform === "win32";

describe.skipIf(win)("importing a folder of Safetensors weights", () => {
  const setup = (marker?: string) => {
    const root = tmp();
    const src = path.join(root, "My Model");
    mkdirSync(src);
    safetensors(path.join(src, "model-00001-of-00002.safetensors"), 10);
    safetensors(path.join(src, "model-00002-of-00002.safetensors"), 6);
    writeFileSync(path.join(src, "config.json"), "{}");
    writeFileSync(path.join(src, "modeling_x.py"), "raise SystemExit");
    if (marker) writeFileSync(path.join(src, marker), "");
    const work = path.join(root, "work");
    // The converter as unpacked and checked before (its download is tested below).
    mkdirSync(path.join(work, `llama.cpp-${pin.build}`), { recursive: true });
    writeFileSync(path.join(work, `llama.cpp-${pin.build}`, ".checked"), pin.sha256);
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    return { root, src, work, out: path.join(root, "models"), uv: program(bin, "uv", FAKE_UV), quantize: program(bin, "llama-quantize", FAKE_QUANTIZE) };
  };

  it("reads the folder's weights and makes the GGUF in the models folder, reporting each step", async () => {
    const t = setup();
    const read = await readSource({ source: t.src, remote: false }, { origin: "https://huggingface.co", signal: new AbortController().signal });
    expect(read.params).toBe(64);
    expect(read.files.map((f) => f.path).sort()).toEqual(["config.json", "model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors"]);
    const events: ImportEvent[] = [];
    const got = await runImport({ attempt: 1, source: { source: t.src, remote: false }, quant: "Q4_K_M", files: read.files, work: t.work, outDir: t.out, uv: t.uv, quantize: t.quantize, origin: "https://huggingface.co", signal: new AbortController().signal, emit: (e) => events.push(e) });
    expect(got.file).toBe(path.join(t.out, "My-Model-Q4_K_M.gguf"));
    expect(readFileSync(got.file, "utf8")).toBe("GGUF-Q4_K_M");
    expect(events.filter((e) => e.type === "step").map((e) => (e as { step: string }).step)).toEqual(["converter", "convert", "quantize"]);
    expect(events.some((e) => e.type === "progress" && e.value === 0.5)).toBe(true);
    // Its work folder is gone; the converter stays for the next import.
    expect(readdirSync(t.work)).toEqual([`llama.cpp-${pin.build}`]);
    // A second import of the same model doesn't replace the first.
    const again = await runImport({ attempt: 2, source: { source: t.src, remote: false }, quant: "Q4_K_M", files: read.files, work: t.work, outDir: t.out, uv: t.uv, quantize: t.quantize, origin: "", signal: new AbortController().signal, emit: () => undefined });
    expect(path.basename(again.file)).toBe("My-Model-Q4_K_M-2.gguf");
  });

  it("keeps F16 as converted, without llama-quantize", async () => {
    const t = setup();
    const got = await runImport({ attempt: 1, source: { source: t.src, remote: false }, quant: "F16", files: [], work: t.work, outDir: t.out, uv: t.uv, quantize: null, origin: "", signal: new AbortController().signal, emit: () => undefined });
    expect(readFileSync(got.file, "utf8")).toBe("GGUF-f16");
  });

  it.each([
    ["no uv", { uv: null }, "no-uv"],
    ["no llama-quantize", { quantize: null }, "no-quantize"],
    ["an architecture the converter doesn't know", { marker: "UNSUPPORTED" }, "unsupported"],
  ] as const)("fails with %s and leaves nothing behind", async (_name, over, error) => {
    const t = setup("marker" in over ? over.marker : undefined);
    const run = runImport({ attempt: 1, source: { source: t.src, remote: false }, quant: "Q4_K_M", files: [], work: t.work, outDir: t.out, uv: "uv" in over ? over.uv : t.uv, quantize: "quantize" in over ? over.quantize : t.quantize, origin: "", signal: new AbortController().signal, emit: () => undefined });
    await expect(run).rejects.toMatchObject({ error });
    expect(existsSync(t.out)).toBe(false);
    expect(readdirSync(t.work)).toEqual([`llama.cpp-${pin.build}`]);
  });

  it("stops the converter when stopped, and deletes its work", async () => {
    const t = setup("SLOW");
    const stop = new AbortController();
    const run = runImport({ attempt: 1, source: { source: t.src, remote: false }, quant: "Q4_K_M", files: [], work: t.work, outDir: t.out, uv: t.uv, quantize: t.quantize, origin: "", signal: stop.signal, emit: (e) => e.type === "step" && e.step === "convert" && setTimeout(() => stop.abort(), 200) });
    await expect(run).rejects.toThrow("stopped");
    expect(readdirSync(t.work)).toEqual([`llama.cpp-${pin.build}`]);
  });

  it("refuses pickled weights", async () => {
    const t = setup();
    const only = path.join(t.root, "pickled");
    mkdirSync(only);
    writeFileSync(path.join(only, "pytorch_model.bin"), "x");
    writeFileSync(path.join(only, "config.json"), "{}");
    await expect(readSource({ source: only, remote: false }, { origin: "", signal: new AbortController().signal })).rejects.toMatchObject({ error: "source", message: "pickled" });
  });

  it("refuses a converter download that doesn't match the pin, and keeps none of it", async () => {
    const t = setup();
    const work = path.join(t.root, "fresh");
    vi.stubGlobal("fetch", async () => new Response("not the release"));
    const run = runImport({ attempt: 1, source: { source: t.src, remote: false }, quant: "Q4_K_M", files: [], work, outDir: t.out, uv: t.uv, quantize: t.quantize, origin: "", signal: new AbortController().signal, emit: () => undefined });
    await expect(run).rejects.toBeInstanceOf(ImportFailure);
    await expect(run).rejects.toMatchObject({ error: "converter-checksum" });
    expect(readdirSync(work)).toEqual([]);
  });
});
