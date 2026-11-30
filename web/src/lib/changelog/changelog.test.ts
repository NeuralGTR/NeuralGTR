import { describe, expect, it } from "vitest";

import { absoluteUrl } from "@/lib/site-url";

import { atomFeed, CHANGELOG, changelogSitemap, changelogUpdated, checkEntries, parseInline, plainText, rssFeed, type ChangelogEntry } from "./changelog";
import { breadcrumbLd, itemListLd, postingLd } from "./json-ld";

/**
 * Contracts of the public changelog (docs/product/web.md#changelog): entries are checked where they enter, item markup
 * parses to runs, and the RSS and Atom feeds are well-formed XML with every entry, escaped, at absolute addresses.
 */

const entry = (over: Partial<ChangelogEntry> = {}): ChangelogEntry => ({
  slug: "2026-01-02-a-release",
  date: "2026-01-02",
  version: "2026.01.02",
  title: "A release",
  summary: "What changed.",
  sections: { new: ["One thing."] },
  ...over,
});

/** Well-formed XML: one root, every tag closed in order, no stray `<` or `&` in text. Enough to catch broken escaping. */
function wellFormed(xml: string): boolean {
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, "");
  const stack: string[] = [];
  let roots = 0;
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos);)/g)) {
    if (m[2] === undefined) return false; // a bare `<` or an unescaped `&`
    const [, close, name, , self] = m;
    if (close) {
      if (stack.pop() !== name) return false;
    } else if (!self) {
      if (stack.length === 0) roots++;
      stack.push(name);
    } else if (stack.length === 0) roots++;
  }
  return stack.length === 0 && roots === 1;
}

describe("checkEntries", () => {
  it("accepts the real changelog", () => {
    expect(checkEntries(CHANGELOG)).toBe(CHANGELOG);
    expect(CHANGELOG.length).toBeGreaterThan(0);
  });

  it("refuses bad entries", () => {
    const bad: [string, ChangelogEntry[]][] = [
      ["slug", [entry({ slug: "Not A Slug" })]],
      ["duplicate", [entry(), entry()]],
      ["date", [entry({ date: "2026-02-30" })]],
      ["date format", [entry({ date: "2/1/2026" })]],
      ["updated before date", [entry({ updated: "2026-01-01" })]],
      ["order", [entry({ slug: "old", date: "2026-01-01" }), entry({ slug: "new", date: "2026-01-03" })]],
      ["no items", [entry({ sections: {} })]],
      ["empty item", [entry({ sections: { fixed: ["  "] } })]],
      ["no title", [entry({ title: " " })]],
    ];
    for (const [name, entries] of bad) expect(() => checkEntries(entries), name).toThrow();
  });

  it("takes the newest change as the changelog's", () => {
    expect(changelogUpdated([entry({ date: "2026-01-02", updated: "2026-03-01" }), entry({ slug: "b", date: "2026-01-01" })])).toBe("2026-03-01");
  });
});

describe("parseInline", () => {
  it("splits bold and code from text", () => {
    expect(parseInline("Use **Settings** and run `ngtr --help` now")).toEqual([
      { kind: "text", text: "Use " },
      { kind: "strong", text: "Settings" },
      { kind: "text", text: " and run " },
      { kind: "code", text: "ngtr --help" },
      { kind: "text", text: " now" },
    ]);
  });

  it("leaves unmatched markers as text", () => {
    expect(parseInline("2 ** 3 and a ` tick")).toEqual([{ kind: "text", text: "2 ** 3 and a ` tick" }]);
    expect(plainText("**Bold** `x`")).toBe("Bold x");
  });
});

describe("feeds", () => {
  const tricky = [entry({ title: 'Tags <b> & "quotes"', sections: { new: ["Run `a < b && c`", "**x** & y"] } })];

  it("are well-formed XML, with entry text escaped", () => {
    for (const feed of [rssFeed(), atomFeed(), rssFeed(tricky), atomFeed(tricky)]) expect(wellFormed(feed)).toBe(true);
    expect(rssFeed(tricky)).toContain("Tags &lt;b&gt; &amp; &quot;quotes&quot;");
    // Item markup becomes HTML, escaped once more as feed text.
    expect(atomFeed(tricky)).toContain("&lt;code&gt;a &amp;lt; b &amp;amp;&amp;amp; c&lt;/code&gt;");
  });

  it("the test's checker catches broken XML", () => {
    expect(wellFormed("<a><b></a></b>")).toBe(false);
    expect(wellFormed("<a>x & y</a>")).toBe(false);
    expect(wellFormed("<a/><b/>")).toBe(false);
  });

  it("RSS lists every entry with an absolute permalink and an RFC 822 date", () => {
    const rss = rssFeed();
    expect(rss).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0"/);
    expect(rss).toContain(`<atom:link href="${absoluteUrl("/changelog/rss.xml")}" rel="self" type="application/rss+xml"/>`);
    expect(rss.match(/<item>/g)).toHaveLength(CHANGELOG.length);
    for (const e of CHANGELOG) expect(rss).toContain(`<guid isPermaLink="true">${absoluteUrl(`/changelog/${e.slug}`)}</guid>`);
    expect(rssFeed([entry()])).toContain("<pubDate>Fri, 02 Jan 2026 00:00:00 GMT</pubDate>");
  });

  it("Atom has ids, self link and RFC 3339 dates for every entry", () => {
    const atom = atomFeed([entry({ updated: "2026-02-01" })]);
    expect(atom).toContain('<feed xmlns="http://www.w3.org/2005/Atom"');
    expect(atom).toContain(`<link rel="self" type="application/atom+xml" href="${absoluteUrl("/changelog/atom.xml")}"/>`);
    expect(atom).toContain("<published>2026-01-02T00:00:00.000Z</published>");
    expect(atom).toContain("<updated>2026-02-01T00:00:00.000Z</updated>");
    expect(atomFeed().match(/<entry>/g)).toHaveLength(CHANGELOG.length);
  });
});

describe("addresses and structured data", () => {
  it("the sitemap lists every entry with its last change", () => {
    const map = changelogSitemap([entry({ updated: "2026-02-01" })]);
    expect(map).toEqual([expect.objectContaining({ url: absoluteUrl("/changelog/2026-01-02-a-release"), lastModified: new Date("2026-02-01T00:00:00Z") })]);
    expect(changelogSitemap()).toHaveLength(CHANGELOG.length);
  });

  it("describes a release as a BlogPosting with its breadcrumb", () => {
    const e = entry({ sections: { new: ["**Bold** thing"] } });
    expect(postingLd(e)).toMatchObject({ "@type": "BlogPosting", headline: "A release", datePublished: "2026-01-02", dateModified: "2026-01-02", articleBody: "Bold thing" });
    expect(breadcrumbLd("Home", "Changelog", e).itemListElement.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(itemListLd(CHANGELOG, "x").numberOfItems).toBe(CHANGELOG.length);
  });
});
