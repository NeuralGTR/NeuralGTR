import { describe, expect, it } from "vitest";

import { freshness, freshParams, hitDate, rankHits } from "./hits";

const today = "2026-11-24";

describe("freshness", () => {
  it("tells news, recent and timeless questions apart", () => {
    expect(freshness("What's in the news today?", today)).toBe("news");
    expect(freshness("latest iPhone price", today)).toBe("recent");
    expect(freshness("Who won the 2026 World Cup?", today)).toBe("recent");
    expect(freshness("Who won the 1998 World Cup?", today)).toBeNull();
    expect(freshness("How do vaccines work?", today)).toBeNull();
    expect(freshParams("news")).toEqual({ categories: "news", time_range: "month" });
    expect(freshParams(null)).toBeNull();
  });
});

describe("hit dates", () => {
  it("uses the engine's date, else a date in the URL", () => {
    expect(hitDate({ publishedDate: "2026-11-23T20:57:00" })).toBe("2026-11-23");
    expect(hitDate({ url: "https://www.theguardian.com/technology/2026/nov/23/x" })).toBeUndefined();
    expect(hitDate({ url: "https://example.com/2025/03/14/story" })).toBe("2025-03-14");
    expect(hitDate({ url: "https://example.com/2024/07/story" })).toBe("2024-07-01");
    expect(hitDate({ url: "https://example.com/item/20251234" })).toBeUndefined();
  });
});

describe("ranking hits", () => {
  const hit = (url: string, title: string, publishedDate?: string) => ({ url, title, content: "", publishedDate });
  it("puts the newest relevant page first for current questions", () => {
    const hits = [
      { hit: hit("https://a.example/old", "Latest iPhone model", "2023-09-01"), rank: 0 },
      { hit: hit("https://b.example/new", "Latest iPhone model announced", "2026-11-20"), rank: 2 },
      { hit: hit("https://c.example/x", "Cooking pasta"), rank: 1 },
    ];
    expect(rankHits(hits, "latest iphone model", today, "recent", 2).map((h) => h.url)).toEqual([
      "https://b.example/new",
      "https://a.example/old",
    ]);
  });
  it("keeps the engines' order for timeless questions, minus off-topic pages", () => {
    const hits = [
      { hit: hit("https://a.example/", "How vaccines work", "2019-01-01"), rank: 0 },
      { hit: hit("https://b.example/", "Vaccines and the immune system", "2026-11-20"), rank: 1 },
      { hit: hit("https://c.example/", "Celebrity gossip"), rank: 2 },
    ];
    expect(rankHits(hits, "how do vaccines work", today, null, 3).map((h) => h.url)).toEqual([
      "https://a.example/",
      "https://b.example/",
      "https://c.example/",
    ]);
  });
});
