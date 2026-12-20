import { describe, expect, it } from "vitest";

import { BUNDLED_CATALOG, betterPick, catalogFrom, newerCatalog, worthTelling, type Catalog } from "./local-catalog";

const row = (over: Record<string, unknown> = {}) => ({ repo: "acme/Next-10B-GGUF", name: "Next 10B", rank: 9, sizes: { Q4_K_M: 6.1 }, added: "2027-01-05", ...over });

describe("catalogFrom (a served list, checked where it enters the app)", () => {
  it("accepts the list the website serves", () => expect(catalogFrom(JSON.parse(JSON.stringify(BUNDLED_CATALOG)))).toEqual(BUNDLED_CATALOG));

  it.each([
    ["not an object", "nope"],
    ["no date", { models: [row()] }],
    ["a date in another format", { updated: "5 Jan 2027", models: [row()] }],
    ["no rows left", { updated: "2027-01-05", models: [row({ repo: "../etc" })] }],
  ])("refuses %s", (_name, json) => expect(catalogFrom(json)).toBeNull());

  it.each([
    ["a repository the app couldn't download from", { repo: "https://evil.example/x" }],
    ["a path in the repository", { repo: "a/../b" }],
    ["markup in the name", { name: "<img src=x>" }],
    ["a long name", { name: "x".repeat(61) }],
    ["no sizes", { sizes: {} }],
    ["a size that isn't one", { sizes: { Q4_K_M: -1 } }],
    ["no day it was added", { added: undefined }],
  ])("drops a row with %s and keeps the rest", (_name, over) => {
    const c = catalogFrom({ updated: "2027-01-05", models: [row(over), row({ repo: "acme/Ok-GGUF", name: "Ok" })] });
    expect(c?.models.map((m) => m.repo)).toEqual(["acme/Ok-GGUF"]);
  });

  it("keeps a valid score and drops one that doesn't add up", () => {
    const score = { date: "2027-01-05", code: { passed: 3, of: 4 }, chat: { passed: 5, of: 6 } };
    expect(catalogFrom({ updated: "2027-01-05", models: [row({ score })] })?.models[0].score).toEqual(score);
    expect(catalogFrom({ updated: "2027-01-05", models: [row({ score: { ...score, code: { passed: 5, of: 4 } } })] })?.models[0].score).toBeUndefined();
  });

  it("keeps the first of two rows for one repository", () => {
    expect(catalogFrom({ updated: "2027-01-05", models: [row(), row({ name: "Again" })] })?.models.map((m) => m.name)).toEqual(["Next 10B"]);
  });
});

describe("newerCatalog", () => {
  const served = (updated: string): Catalog => ({ updated, models: [row()] });
  it("uses a served list only when it is newer than the bundled one", () => {
    expect(newerCatalog(BUNDLED_CATALOG, served("2099-01-01")).updated).toBe("2099-01-01");
    expect(newerCatalog(BUNDLED_CATALOG, served(BUNDLED_CATALOG.updated))).toBe(BUNDLED_CATALOG);
    expect(newerCatalog(BUNDLED_CATALOG, served("2020-01-01"))).toBe(BUNDLED_CATALOG);
    expect(newerCatalog(BUNDLED_CATALOG, null)).toBe(BUNDLED_CATALOG);
  });
});

describe("betterPick", () => {
  const offered = [
    { repo: "unsloth/Qwen3.5-9B-GGUF", rank: 4, recommended: true },
    { repo: "unsloth/Qwen3.8-27B-GGUF", rank: 6, recommended: false },
    { repo: "ggml-org/gpt-oss-20b-GGUF", rank: 5, recommended: true },
  ];
  it.each([
    ["the best that fits, above every model here", ["ggml-org/Qwen3.5-4B-GGUF"], "ggml-org/gpt-oss-20b-GGUF"],
    ["nothing when a model here already ranks above it", ["unsloth/Qwen3.8-27B-GGUF"], null],
    ["nothing when only the user's own models are here", ["someone/own-model", undefined], null],
    ["nothing when nothing is downloaded (the first-run card covers that)", [], null],
  ] as const)("finds %s", (_name, have, want) => expect(betterPick(have, BUNDLED_CATALOG, offered)?.repo ?? null).toBe(want));
});

describe("worthTelling", () => {
  const before: Catalog = { updated: "2026-12-20", models: [row({ repo: "a/old" })] };
  it("tells once about a model a newer list brought", () => {
    expect(worthTelling(before, { repo: "a/new" }, [])).toBe(true);
    expect(worthTelling(before, { repo: "a/new" }, ["a/new"])).toBe(false);
    expect(worthTelling(before, { repo: "a/old" }, [])).toBe(false);
    expect(worthTelling(before, null, [])).toBe(false);
  });
});
