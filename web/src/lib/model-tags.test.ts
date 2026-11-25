import { describe, expect, it } from "vitest";

import { isGtrFineTune, modelFamily, modelTags } from "./model-tags";

const labels = (m: Parameters<typeof modelTags>[0]) => modelTags(m).map((t) => t.label);
const openai = { id: "abc123", kind: "openai" as const, label: "OpenAI" };
const custom = { id: "def456", kind: "custom" as const, label: "Ollama" };

describe("model tags", () => {
  it("puts GTR and GTR FT models in the GTR Family", () => {
    expect(modelFamily({ id: "gtr-1-mini-chat" })).toBe("gtr");
    expect(modelFamily({ id: "gtr-1-9b-ft-chat" })).toBe("gtr");
    expect(isGtrFineTune({ id: "gtr-1-9b-ft-chat" })).toBe(true);
    expect(isGtrFineTune({ id: "gtr-1-mini-chat" })).toBe(false);
  });

  it("marks everything else Non-GTR, even an external id that starts with gtr-", () => {
    expect(modelFamily({ id: "qwen3.5-35b-a3b", experimental: true })).toBe("other");
    expect(modelFamily({ id: "ext:abc123:gtr-fake", provider: openai })).toBe("other");
  });

  it("tags GTR refusal-free and unscreened, FT models fine-tuned", () => {
    expect(labels({ id: "gtr-1-9b-ft-chat" })).toEqual(["Refusal-free", "No content filter", "Fine-tuned"]);
    expect(labels({ id: "gtr-1-mini-chat" })).toEqual(["Refusal-free", "No content filter", "Not fine-tuned"]);
  });

  it("tags filtered when the deployment's content setting is on", () => {
    expect(labels({ id: "gtr-1-9b-ft-chat", filtered: true })[1]).toBe("Filtered");
  });

  it("tags other models by maker and provider", () => {
    expect(labels({ id: "qwen3.5-35b-a3b", experimental: true })).toEqual(["Censored", "No content filter", "Not fine-tuned"]);
    expect(labels({ id: "qwen3.5-35b-a3b", experimental: true })[0]).toBe("Refusal-free");
    expect(labels({ id: "ext:abc123:gpt-x", provider: openai })).toEqual(["Censored", "Filtered", "Not fine-tuned"]);
    expect(labels({ id: "ext:def456:llama", provider: custom })[1]).toBe("No content filter");
  });
});
