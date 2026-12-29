import { describe, expect, it } from "vitest";
import { isLoadingModel, isResearchModel, parseServers, routeTable, shouldFallback, smallestContext } from "./model-servers";

describe("parseServers", () => {
  it("reads plain URLs in order and strips trailing slashes", () => {
    expect(parseServers(" http://a:8000/ , http://b:8090,")).toEqual([{ url: "http://a:8000" }, { url: "http://b:8090" }]);
  });

  it("reads declared models after #", () => {
    expect(parseServers("https://x.modal.run#gtr-1-9b-ft-chat;other,http://cpu:8080")).toEqual([
      { url: "https://x.modal.run", models: ["gtr-1-9b-ft-chat", "other"] },
      { url: "http://cpu:8080" },
    ]);
  });

  it("reads a declared context after @", () => {
    expect(parseServers("https://x.modal.run#gtr-1-9b-ft-chat@32768;other@x;third")).toEqual([
      { url: "https://x.modal.run", models: ["gtr-1-9b-ft-chat", "other", "third"], contexts: { "gtr-1-9b-ft-chat": 32768 } },
    ]);
  });

  it("reads +vision after a declared model", () => {
    expect(parseServers("https://x.modal.run#qwen3.8-27b@65536+vision;other")).toEqual([
      { url: "https://x.modal.run", models: ["qwen3.8-27b", "other"], contexts: { "qwen3.8-27b": 65536 }, vision: ["qwen3.8-27b"] },
    ]);
  });

  it("reads +video next to +vision", () => {
    expect(parseServers("https://x.modal.run#gemma@262144+vision+video")).toEqual([
      { url: "https://x.modal.run", models: ["gemma"], contexts: { gemma: 262144 }, vision: ["gemma"], video: ["gemma"] },
    ]);
  });

  it("ignores an empty fragment", () => {
    expect(parseServers("http://a#")).toEqual([{ url: "http://a" }]);
  });
});

describe("routeTable", () => {
  it("keeps every server of an id, first choice first", () => {
    const routes = routeTable([
      { url: "gpu", ids: ["gtr"] },
      { url: "down", ids: null },
      { url: "cpu", ids: ["gtr", "nano"] },
    ]);
    expect(routes.get("gtr")).toEqual(["gpu", "cpu"]);
    expect(routes.get("nano")).toEqual(["cpu"]);
  });
});

describe("smallestContext", () => {
  it("takes the smallest known context, so every fallback server can take the chat", () => {
    expect(smallestContext([32768, undefined, 8192])).toBe(8192);
    expect(smallestContext([undefined, 0])).toBeUndefined();
  });
});

describe("isResearchModel", () => {
  it("marks gtr nano, smoke and listed ids only", () => {
    expect(isResearchModel("gtr-1-nano")).toBe(true);
    expect(isResearchModel("gtr-1-nano-chat")).toBe(true);
    expect(isResearchModel("gtr-2-nano")).toBe(true);
    expect(isResearchModel("gtr-1-mini-chat")).toBe(false);
    expect(isResearchModel("gtr-1-9b-ft-chat")).toBe(false);
    expect(isResearchModel("smoke-chat")).toBe(true);
    expect(isResearchModel("my-test", ["my-test"])).toBe(true);
  });
});


describe("isLoadingModel", () => {
  it("spots llama-server's model-loading 503 only", () => {
    expect(isLoadingModel(503, '{"error":{"message":"Loading model","type":"unavailable_error","code":503}}')).toBe(true);
    expect(isLoadingModel(503, "Service Unavailable")).toBe(false);
    expect(isLoadingModel(500, "Loading model")).toBe(false);
  });
});

describe("shouldFallback", () => {
  it("retries server errors, rate limits and exhausted credits only", () => {
    for (const s of [500, 502, 503, 504, 429, 402]) expect(shouldFallback(s)).toBe(true);
    for (const s of [200, 400, 401, 404, 413]) expect(shouldFallback(s)).toBe(false);
  });
});
