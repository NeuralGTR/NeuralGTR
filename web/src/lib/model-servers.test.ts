import { describe, expect, it } from "vitest";
import { parseServers, routeTable, shouldFallback } from "./model-servers";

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

describe("shouldFallback", () => {
  it("retries server errors, rate limits and exhausted credits only", () => {
    for (const s of [500, 502, 503, 504, 429, 402]) expect(shouldFallback(s)).toBe(true);
    for (const s of [200, 400, 401, 404, 413]) expect(shouldFallback(s)).toBe(false);
  });
});
