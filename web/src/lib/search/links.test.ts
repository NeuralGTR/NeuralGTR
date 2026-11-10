import { describe, expect, it } from "vitest";

import { extractLinks, pageExcerpt } from "./links";
import { linksMessage } from "./prompt";

describe("extractLinks", () => {
  it("finds URLs, drops trailing punctuation and unmatched brackets, dedupes", () => {
    const text =
      "Read https://example.com/a. And (see https://en.wikipedia.org/wiki/Foo_(bar)) or https://example.com/a, then https://x.org/q?a=1!";
    expect(extractLinks(text)).toEqual(["https://example.com/a", "https://en.wikipedia.org/wiki/Foo_(bar)", "https://x.org/q?a=1"]);
  });

  it("skips local and private addresses and stops at the limit", () => {
    expect(extractLinks("http://localhost:3000 http://192.168.1.1/x http://10.0.0.1 ftp://a.org https://ok.org")).toEqual(["https://ok.org"]);
    expect(extractLinks("https://a.org https://b.org https://c.org https://d.org", 2)).toEqual(["https://a.org", "https://b.org"]);
  });

  it("finds nothing in plain text", () => {
    expect(extractLinks("no links here, just example.com")).toEqual([]);
  });
});

describe("pageExcerpt", () => {
  it("keeps short pages whole and long ones as their opening plus matching passages", () => {
    expect(pageExcerpt("short page", 100, () => "unused")).toBe("short page");
    const long = "Intro line about the page.\n" + "filler text. ".repeat(100);
    const out = pageExcerpt(long, 200, (rest, budget) => {
      expect(budget).toBeLessThan(200);
      return "matching passage";
    });
    expect(out.startsWith("Intro line")).toBe(true);
    expect(out.endsWith("… matching passage")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(200 + 20);
  });
});

describe("linksMessage", () => {
  it("numbers the pages, flags unreadable ones and asks for citations", () => {
    const msg = linksMessage(
      "summarize these",
      [
        { n: 1, title: "A", url: "https://a.org", snippet: "" },
        { n: 2, title: "https://b.org", url: "https://b.org", snippet: "" },
      ],
      ["page a text", ""],
      "2026-11-10",
    );
    expect(msg).toContain("[1] A\nURL: https://a.org\npage a text");
    expect(msg).toContain("[2] https://b.org\nURL: https://b.org\n(This page could not be read");
    expect(msg).toContain("[1], [2]");
    expect(msg.endsWith("Message: summarize these")).toBe(true);
  });
});
