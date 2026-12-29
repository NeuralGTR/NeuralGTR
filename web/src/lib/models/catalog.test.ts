import { describe, expect, it } from "vitest";

import { lookupModel, parseCatalog, priceLabel } from "./catalog";

// The shape of models.dev's api.json, cut down.
const raw = {
  anthropic: {
    id: "anthropic",
    models: {
      "claude-x": {
        id: "claude-x",
        name: "Claude X",
        tool_call: true,
        reasoning: true,
        modalities: { input: ["text", "image", "pdf"], output: ["text"] },
        limit: { context: 1_000_000, output: 128_000 },
        cost: { input: 10, output: 50, cache_read: 1, cache_write: 12.5 },
      },
    },
  },
  google: { models: { "gemini-y": { name: "Gemini Y", modalities: { input: ["text"] }, limit: { context: 0, output: 8192 }, cost: { input: 0.1, output: 0.4 } } } },
  openrouter: { models: { "qwen/qwen-z": { name: "Qwen Z", limit: { context: 262_144 }, cost: { input: 0.2, output: 0.6 } } } },
  somehost: {
    models: {
      "acme/open-w": { name: "Open W", limit: { context: 131_072 }, modalities: { input: ["text", "image"] }, cost: { input: 1, output: 2 } },
      "acme/watch-v": { name: "Watch V", limit: { context: 131_072 }, modalities: { input: ["text", "image", "video"] } },
    },
  },
  broken: { models: "nope" },
  junk: null,
};

describe("model catalog", () => {
  const catalog = parseCatalog(raw);

  it("reads limits, capabilities and prices of the providers we connect to", () => {
    expect(lookupModel(catalog, "anthropic", "claude-x")).toEqual({
      name: "Claude X",
      context: 1_000_000,
      output: 128_000,
      vision: true,
      video: false,
      tools: true,
      reasoning: true,
      pricing: { input: 10, output: 50, cache_read: 1, cache_write: 12.5 },
    });
  });

  it("treats a 0 limit as not listed, and matches Gemini's models/ prefix", () => {
    const e = lookupModel(catalog, "gemini", "models/gemini-y");
    expect(e?.context).toBeUndefined();
    expect(e?.output).toBe(8192);
    expect(e?.vision).toBe(false);
  });

  it("matches OpenRouter ids with their maker", () => {
    expect(lookupModel(catalog, "openrouter", "qwen/qwen-z")?.context).toBe(262_144);
  });

  it("matches a custom endpoint's model by bare id, without another provider's price", () => {
    const e = lookupModel(catalog, "custom", "Open-W");
    expect(e?.context).toBe(131_072);
    expect(e?.vision).toBe(true);
    expect(e?.pricing).toBeUndefined();
    expect(lookupModel(catalog, "custom", "qwen3:8b")).toBeNull();
    expect(e?.video).toBe(false);
    expect(lookupModel(catalog, "custom", "watch-v")?.video).toBe(true);
  });

  it("skips malformed input and works without a catalog", () => {
    expect(parseCatalog("nope")).toEqual({ providers: {}, any: {} });
    expect(Object.keys(catalog.providers).sort()).toEqual(["anthropic", "google", "openrouter"]);
    expect(lookupModel(null, "openai", "gpt-x")).toBeNull();
  });

  it("labels prices per million tokens", () => {
    expect(priceLabel({ input: 3, output: 15 }).label).toBe("$3 / $15");
    expect(priceLabel({ input: 0.075, output: 0.3 }).label).toBe("$0.075 / $0.3");
    expect(priceLabel({ input: 1.25, output: 10 }).label).toBe("$1.25 / $10");
    expect(priceLabel({ input: 0, output: 0 }).label).toBe("Free");
  });
});
