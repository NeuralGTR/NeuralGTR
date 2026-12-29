/** Custom local models: what goes into each format's request, and the file one is shared as. */

import { describe, expect, it } from "vitest";

import { cleanCustom } from "@/lib/models/local-custom";

import { writeZip } from "./code/zip";
import { applyCustom, readShared, writeShared } from "./local-custom";

const own = { system: "Be brief.", options: { temperature: 0.2, topK: 5, minP: 0.1, repeatPenalty: 1.1, maxTokens: 50 } };
const user = { role: "user", content: "hi" };

describe("a request to a custom model", () => {
  it.each<[string, string, object, object]>([
    ["gets the instructions and settings", "/v1/chat/completions", { messages: [user] }, { messages: [{ role: "system", content: "Be brief." }, user], temperature: 0.2, top_k: 5, min_p: 0.1, repeat_penalty: 1.1, repetition_penalty: 1.1, max_tokens: 50 }],
    ["keeps the caller's own settings", "/v1/completions", { prompt: "x", temperature: 0, top_k: 1, min_p: 0, repeat_penalty: 1, max_completion_tokens: 9 }, { prompt: "x", temperature: 0, top_k: 1, min_p: 0, repeat_penalty: 1, max_completion_tokens: 9 }],
    ["has both instructions, the caller's last", "/v1/chat/completions", { messages: [{ role: "developer", content: "Use French." }], temperature: 1, top_k: 1, min_p: 1, repeat_penalty: 1, max_tokens: 1 }, { messages: [{ role: "developer", content: "Be brief.\n\nUse French." }], temperature: 1, top_k: 1, min_p: 1, repeat_penalty: 1, max_tokens: 1 }],
    ["in the Responses format", "/v1/responses", { input: "hi", instructions: "Use French." }, { input: "hi", instructions: "Be brief.\n\nUse French.", temperature: 0.2, max_output_tokens: 50 }],
    ["in Anthropic's format, whose limit is the caller's", "/v1/messages", { system: [{ type: "text", text: "Use French." }], max_tokens: 9 }, { system: [{ type: "text", text: "Be brief." }, { type: "text", text: "Use French." }], max_tokens: 9, temperature: 0.2, top_k: 5 }],
    ["counts its instructions", "/v1/messages/count_tokens", { messages: [] }, { messages: [], system: "Be brief." }],
    ["passes on what has no instructions", "/v1/audio/transcriptions", { model: "m" }, { model: "m" }],
  ])("%s", (_name, path, body, sent) => {
    expect(applyCustom(path, body as Record<string, unknown>, own)).toEqual(sent);
  });
});

describe("a custom model's fields", () => {
  it.each<[string, object]>([
    ["no name", { name: " " }],
    ["a setting outside its range", { name: "a", options: { temperature: 3 } }],
    ["a setting that isn't one", { name: "a", options: { constructor: 1 } }],
    ["part of a token", { name: "a", options: { maxTokens: 1.5 } }],
    ["words for a number", { name: "a", options: { topP: "0.5" } }],
    ["an adapter strength past its range", { name: "a", scale: 9 }],
    ["instructions that never end", { name: "a", system: "x".repeat(32_001) }],
  ])("are refused with %s", (_name, input) => expect(cleanCustom(input)).toBeNull());
});

describe("a shared model's file", () => {
  const shared = { name: "Mine", ...own, scale: 0.5, base: { name: "Base", repo: "org/Base-GGUF", quant: "Q4_K_M" } };
  it.each([null, { name: "lora.gguf", data: Buffer.from("weights") }])("reads back as it was written (adapter: %o)", (adapter) => {
    expect(readShared(writeShared({ ...shared, adapter }))).toEqual({ ...shared, adapter });
  });
  const zip = (about: object) => writeZip([{ name: "model.json", data: Buffer.from(JSON.stringify(about)) }]);
  it.each([
    ["another kind of file", Buffer.from("GGUF")],
    ["a newer version's", zip({ format: 2, ...shared, adapter: null })],
    ["one that lost its adapter", zip({ format: 1, ...shared, adapter: "lora.gguf" })],
    ["one with settings out of range", zip({ format: 1, ...shared, options: { temperature: 99 }, adapter: null })],
  ])("refuses %s", (_name, file) => expect(readShared(file)).toBeNull());
});
