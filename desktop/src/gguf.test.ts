import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readGguf } from "./gguf";
import { ggufFile } from "./test/gguf-file";

let dir: string;
beforeAll(() => (dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-gguf-"))));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const read = (bytes: Buffer) => {
  const file = path.join(dir, "m.gguf");
  writeFileSync(file, bytes);
  return readGguf(file);
};

describe("a GGUF header", () => {
  it("counts only a hybrid model's attention layers, from their tensors", () => {
    const meta = { "general.architecture": "qwen35", "qwen35.block_count": 3, "qwen35.context_length": 262_144, "qwen35.attention.head_count": 16 };
    const tensors = { "blk.1.attn_k.weight": [2560, 512], "blk.1.attn_v.weight": [2560, 512], "blk.0.ssm_in.weight": [2560, 100] };
    expect(read(ggufFile(meta, tensors))).toEqual({ arch: "qwen35", trained: 262_144, cache: [{ values: 1024, window: null }], decision: null, task: null, width: null, mtp: false, embed: false });
  });
  it("counts from the metadata when the layers have no tensors of their own, or are in a split model's other files", () => {
    const meta = { "general.architecture": "x", "x.block_count": 2, "x.embedding_length": 64, "x.attention.head_count": 8, "x.attention.head_count_kv": 2 };
    const both = [{ values: 32, window: null }, { values: 32, window: null }];
    expect(read(ggufFile(meta, { "blk.0.attn_qkv.weight": [64, 64] }))?.cache).toEqual(both);
    expect(read(ggufFile({ ...meta, "split.count": 3 }, { "blk.0.attn_k.weight": [64, 16] }))?.cache).toEqual(both);
  });
  it("keeps a sliding window's layers to their window", () => {
    const meta = { "general.architecture": "g", "g.block_count": 2, "g.attention.head_count": 1, "g.attention.key_length": 4, "g.attention.sliding_window": 512, "g.attention.sliding_window_pattern": [true, false] };
    expect(read(ggufFile(meta, {}))?.cache).toEqual([{ values: 8, window: 512 }, { values: 8, window: null }]);
  });
  it("finds the model's own prediction layers, which take none of the chat's context", () => {
    const meta = { "general.architecture": "q", "q.block_count": 2, "q.nextn_predict_layers": 1 };
    const tensors = { "blk.0.attn_k.weight": [8, 8], "blk.0.attn_v.weight": [8, 8], "blk.1.attn_k.weight": [8, 8], "blk.1.attn_v.weight": [8, 8] };
    expect(read(ggufFile(meta, tensors))).toMatchObject({ mtp: true, cache: [{ values: 16 }] });
  });
  it.each<[string, Record<string, unknown>, boolean]>([
    ["a decoder that says how its vectors are pooled (Qwen3-Embedding)", { "general.architecture": "qwen3", "qwen3.pooling_type": 3 }, true],
    ["an encoder (nomic-embed-text)", { "general.architecture": "nomic-bert", "nomic-bert.pooling_type": 1 }, true],
    ["an encoder that doesn't say", { "general.architecture": "bert" }, true],
    ["a reranker", { "general.architecture": "qwen3", "qwen3.pooling_type": 4 }, false],
    ["a chat model", { "general.architecture": "qwen3" }, false],
  ])("tells an embedding model: %s", (_name, meta, embed) => expect(read(ggufFile(meta, {}))?.embed).toBe(embed));
  it.each<[string, Buffer]>([
    ["another kind of file", Buffer.from("not a model at all, just some text")],
    ["an empty file", Buffer.alloc(0)],
    ["a file cut short", ggufFile({ "general.architecture": "q", "q.block_count": 2 }, {}).subarray(0, 60)],
    ["a count no header has", Buffer.concat([Buffer.from("GGUF"), Buffer.from([3, 0, 0, 0]), Buffer.alloc(16, 0xff)])],
  ])("is null for %s", (_name, bytes) => expect(read(bytes)).toBeNull());
  it("is null for a file that isn't there", () => expect(readGguf(path.join(dir, "none.gguf"))).toBeNull());
});
