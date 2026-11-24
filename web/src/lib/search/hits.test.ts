import { describe, expect, it } from "vitest";

import { freshness, freshParams, hitDate, rankHits, yearsIn } from "./hits";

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
  it("puts pages about the asked year above last year's", () => {
    const hits = [
      { hit: hit("https://a.example/best-phones-2025", "Best phones 2025", "2025-12-01"), rank: 0 },
      { hit: hit("https://b.example/phones", "The best phones you can buy", "2025-06-01"), rank: 1 },
      { hit: hit("https://c.example/best-phones", "Best phones of 2026", "2026-10-02"), rank: 3 },
    ];
    expect(rankHits(hits, "best phones 2026", today, "recent", 3).map((h) => h.url)[0]).toBe("https://c.example/best-phones");
  });
  it("prefers this month's and this year's pages for current questions", () => {
    const hits = [
      { hit: hit("https://a.example/laptops", "Best laptops of 2024"), rank: 0 },
      { hit: hit("https://b.example/laptops", "Best laptops right now", "2026-02-10"), rank: 1 },
      { hit: hit("https://c.example/laptops", "Best laptops right now", "2026-11-18"), rank: 2 },
    ];
    expect(rankHits(hits, "best laptops right now", today, "recent", 3).map((h) => h.url)).toEqual([
      "https://c.example/laptops",
      "https://b.example/laptops",
      "https://a.example/laptops",
    ]);
  });
  it("keeps older pages first when the question asks about the past", () => {
    const hits = [
      { hit: hit("https://a.example/", "1998 World Cup final", "2020-01-01"), rank: 0 },
      { hit: hit("https://b.example/", "World Cup 2026 news", "2026-11-20"), rank: 1 },
    ];
    expect(rankHits(hits, "who won the 1998 World Cup", today, null, 2)[0].url).toBe("https://a.example/");
    expect(yearsIn("from 1998 to 2026, 1998 again, 12345")).toEqual([1998, 2026]);
  });
});
