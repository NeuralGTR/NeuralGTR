import { describe, expect, it } from "vitest";

import {
  bestFor,
  isFast,
  makerFromName,
  modelCard,
  modelTitle,
  rankedFor,
  rankedStrengths,
  strengthScore,
} from "./model-strengths";

const gtr = { id: "gtr-1-9b-ft-chat" };
const qwen27 = {
  id: "qwen3.8-27b",
  vision: true,
};
const qwen35 = { id: "qwen3.6-35b-a3b" };
const gemma = {
  id: "gemma-4-26b-a4b",
  vision: true,
};
const oss = { id: "gpt-oss-20b" };
const all = [gtr, qwen35, qwen27, gemma, oss];

describe("model strengths", () => {
  it("picks the best model on offer for each strength", () => {
    const best = bestFor(all);
    expect(best.get("qwen3.6-35b-a3b")).toEqual(["chat"]);
    expect(best.get("qwen3.8-27b")).toEqual(["coding", "vision"]);
    expect(best.has("gtr-1-9b-ft-chat")).toBe(false);
  });

  it("gives Qwen4 35B chat and coding, and leaves vision to Qwen3.8 27B", () => {
    const best = bestFor([...all, { id: "qwen4-35b-a3b" }]);
    expect(best.get("qwen4-35b-a3b")).toEqual(["chat", "coding"]);
    expect(best.get("qwen3.8-27b")).toEqual(["vision"]);
  });

  it("moves the badge when the best model is gone", () => {
    const best = bestFor([gtr, gemma, oss]);
    // GTR and Gemma tie on chat: the one listed first (GTR) keeps it.
    expect(best.get("gtr-1-9b-ft-chat")).toEqual(["chat"]);
    expect(best.get("gemma-4-26b-a4b")).toEqual(["vision"]);
    expect(best.get("gpt-oss-20b")).toEqual(["coding"]);
  });

  it("counts vision only when the server reads images with the model", () => {
    expect(strengthScore({ ...qwen27, vision: false }, "vision")).toBe(0);
    expect(rankedFor(all, "vision").map((m) => m.id)).toEqual([
      "qwen3.8-27b",
      "gemma-4-26b-a4b",
    ]);
  });

  it("never ranks unknown or research models", () => {
    expect(strengthScore({ id: "some-new-model" }, "chat")).toBe(0);
    expect(
      strengthScore({ id: "qwen3.8-27b", research: true }, "coding"),
    ).toBe(0);
    expect(bestFor([{ id: "some-new-model" }]).size).toBe(0);
    expect(rankedStrengths([{ id: "some-new-model" }])).toEqual([]);
  });

  it("matches the user's own providers by the model's name", () => {
    expect(
      strengthScore(
        {
          id: "ext:abc123:qwen3.8-27b",
          provider: { id: "abc123", kind: "custom", label: "Ollama" },
        },
        "coding",
      ),
    ).toBe(9);
  });

  it("marks mixture-of-experts models fast", () => {
    expect(isFast(qwen35)).toBe(true);
    expect(isFast(qwen27)).toBe(false);
  });

  it("names the models it knows and leaves others alone", () => {
    expect(modelCard(qwen27)).toMatchObject({ title: "Qwen3.8 27B", maker: "Qwen" });
    expect(modelCard({ id: "some-new-model" })).toBeUndefined();
  });

  // A GGUF on this computer is named by its file; someone else's fine-tune of a model we know must not be told it is that model.
  it.each([
    ["qwen3.5-9b", "Qwen3.5 9B"],
    ["local-x/qwen3.5-9b-ud-q4-k-xl", "Qwen3.5 9B"],
    ["ext:abc:unsloth/qwen3.5-9b-instruct-q8-0", "Qwen3.5 9B"],
    ["gemma-4-31b-it-qat-q4-0", "Gemma 4 31B"],
    ["gpt-oss-20b-mxfp4", "gpt-oss 20B"],
    ["qwen3.6-35b-a3b-gguf-2", "Qwen3.6 35B"],
    ["ext:abc:unsloth/qwen4-35b-a3b-ud-iq4-xs", "Qwen4 35B"],
    ["qwen4-35b-a3b-heretic-iq4-xs", undefined],
    ["gtr-1-9b-ft-chat", "GTR-1 9B"],
    ["local-x/qwen3.5-9b-the-defiant-fable-uncnr-heretic-neo-m", undefined],
    ["qwen3.5-9b-abliterated-q4-k-m", undefined],
    ["deepseek-r1-distill-qwen3.5-9b", undefined],
    ["gemma-4-31b-it-v2", undefined],
  ])("%s is %s", (id, title) => {
    expect(modelCard({ id })?.title).toBe(title);
  });
});

describe("makerFromName", () => {
  it.each([
    ["Qwen3-4B-Instruct-2507-Q4_K_M", "Qwen"],
    ["gemma-3-4b-it-Q4_K_M", "Google"],
    ["Devstral-Small-2507-Q4_K_M", "Mistral"],
    ["gpt-oss-20b-mxfp4", "OpenAI"],
    ["DeepSeek-R1-Distill-Qwen-7B", "DeepSeek"],
    ["Hermes-3-Llama-3.1-8B", "Nous"],
    ["meta-llama/llama-3.3-70b-instruct", "Meta"],
    ["Phi-4-mini-instruct", "Microsoft"],
    ["SmolLM3-3B", "Hugging Face"],
    ["my-own-finetune", undefined],
  ])("%s is made by %s", (name, maker) => {
    expect(makerFromName(name)).toBe(maker);
  });
});

describe("modelTitle", () => {
  // The one name every app shows for a model (web, desktop, extension, ngtr).
  it.each([
    [{ id: "qwen4-35b-a3b" }, undefined, "Qwen4 35B"],
    [{ id: "unsloth/Qwen3.8-27B-UD-Q4_K_XL" }, undefined, "Qwen3.8 27B"],
    [{ id: "qwen4-35b-a3b" }, "My model", "My model"],
    [{ id: "qwen4-35b-a3b" }, "   ", "Qwen4 35B"],
    [{ id: "Qwen3.5-9B-Abliterated" }, undefined, "Qwen3.5-9B-Abliterated"],
    [{ id: "ext:abc:claude-sonnet" }, undefined, "claude-sonnet"],
  ])("%o with alias %o → %s", (m, alias, want) => {
    expect(modelTitle(m, alias)).toBe(want);
  });
});
