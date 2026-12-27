import { describe, expect, it } from "vitest";

import { absoluteUrl } from "@/lib/site-url";
import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { atomFeed, changelogSitemap, latestRelease, parseReleases, plainText, releasePath, releasesUrl, rssFeed, sourceRepo, summaryOf } from "./changelog";
import { breadcrumbLd, itemListLd, postingLd } from "./json-ld";

/**
 * Contracts of the public changelog (docs/product/web.md#changelog): GitHub's releases reply is checked where it
 * enters, summaries are plain text, and the RSS and Atom feeds are well-formed XML with every release, escaped, at
 * absolute addresses. The fixture is a GitHub `GET /repos/{owner}/{repo}/releases` reply.
 */

const RELEASES = parseReleases(RELEASES_REPLY);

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

describe("parseReleases", () => {
  it("keeps published releases with safe tags and GitHub links, newest first", () => {
    expect(RELEASES.map((r) => r.tag)).toEqual(["v0.3.0-beta.1", "v0.2.0", "v0.1.0"]);
    expect(RELEASES[1]).toEqual({
      tag: "v0.2.0",
      title: "Local models",
      date: "2026-02-01",
      published: Date.UTC(2026, 1, 1, 12) / 1000,
      notes: "Run models on [your own computer](https://neuralgtr.com/local-models).\r\n\r\n### Fixed\r\n- A crash",
      url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0",
      prerelease: false,
      assets: expect.any(Array),
    });
  });

  it("names an untitled release by its tag and gives it empty notes", () => {
    expect(RELEASES[2]).toMatchObject({ tag: "v0.1.0", title: "v0.1.0", notes: "" });
  });

  it("refuses a reply that isn't a list, and skips entries that aren't objects", () => {
    expect(() => parseReleases({ message: "Not Found" })).toThrow();
    expect(parseReleases([null, 3, "x"])).toEqual([]);
  });

  it("marks the newest stable release as the latest, never a pre-release", () => {
    expect(latestRelease(RELEASES)?.tag).toBe("v0.2.0");
    expect(latestRelease(RELEASES.filter((r) => r.prerelease))).toBeUndefined();
  });
});

describe("the repository", () => {
  it("comes from the site's source link", () => {
    expect(sourceRepo("https://github.com/someone/Some.Repo")).toEqual({ owner: "someone", repo: "Some.Repo" });
    expect(sourceRepo("https://github.com/someone/repo.git")).toEqual({ owner: "someone", repo: "repo" });
    expect(releasesUrl("https://github.com/someone/repo/")).toBe("https://github.com/someone/repo/releases");
  });

  it("is none for a missing or non-GitHub link", () => {
    expect(sourceRepo(null)).toBeUndefined();
    expect(sourceRepo("https://gitlab.com/a/b")).toBeUndefined();
    expect(releasesUrl(null)).toBeUndefined();
  });
});

describe("summaries", () => {
  it("take the first paragraph that isn't a heading, as plain text", () => {
    expect(summaryOf(RELEASES[0])).toBe("Try team spaces & ngtr sync before they ship.");
    expect(summaryOf(RELEASES[1])).toBe("Run models on your own computer.");
    expect(summaryOf(RELEASES[2])).toBe("");
  });

  it("cut long text at a word", () => {
    const long = { ...RELEASES[1], notes: "word ".repeat(100) };
    const s = summaryOf(long, 50);
    expect(s.length).toBeLessThanOrEqual(51);
    expect(s.endsWith("word…")).toBe(true);
  });

  it("drop markup, HTML and code blocks", () => {
    expect(plainText("# Title\n\n> **Bold** _it_ ![pic](x.png) <img src=x>\n\n```\ncode\n```")).toBe("Title\n\nBold it pic");
  });
});

describe("feeds", () => {
  it("are well-formed XML, with release text escaped", () => {
    for (const feed of [rssFeed(RELEASES), atomFeed(RELEASES), rssFeed([]), atomFeed([])]) expect(wellFormed(feed)).toBe(true);
    expect(rssFeed(RELEASES)).toContain("<title>Beta: &lt;Teams&gt; &amp; sync</title>");
  });

  it("the test's checker catches broken XML", () => {
    expect(wellFormed("<a><b></a></b>")).toBe(false);
    expect(wellFormed("<a>x & y</a>")).toBe(false);
    expect(wellFormed("<a/><b/>")).toBe(false);
  });

  it("RSS lists every release with an absolute permalink, an RFC 822 date and a summary", () => {
    const rss = rssFeed(RELEASES);
    expect(rss).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0"/);
    expect(rss).toContain(`<atom:link href="${absoluteUrl("/changelog/rss.xml")}" rel="self" type="application/rss+xml"/>`);
    expect(rss.match(/<item>/g)).toHaveLength(RELEASES.length);
    for (const r of RELEASES) expect(rss).toContain(`<guid isPermaLink="true">${absoluteUrl(`/changelog/${r.tag}`)}</guid>`);
    expect(rss).toContain("<pubDate>Sun, 01 Feb 2026 00:00:00 GMT</pubDate>");
    expect(rss).toContain("<description>NeuralGTR v0.1.0 is out.</description>");
  });

  it("Atom has ids, a self link and RFC 3339 dates for every release", () => {
    const atom = atomFeed(RELEASES);
    expect(atom).toContain('<feed xmlns="http://www.w3.org/2005/Atom"');
    expect(atom).toContain(`<link rel="self" type="application/atom+xml" href="${absoluteUrl("/changelog/atom.xml")}"/>`);
    expect(atom).toContain("<updated>2026-03-10T00:00:00.000Z</updated>");
    expect(atom.match(/<entry>/g)).toHaveLength(RELEASES.length);
  });
});

describe("addresses and structured data", () => {
  it("the sitemap lists every release with its date", () => {
    expect(changelogSitemap(RELEASES)).toContainEqual(expect.objectContaining({ url: absoluteUrl("/changelog/v0.2.0"), lastModified: new Date("2026-02-01T00:00:00Z") }));
    expect(changelogSitemap(RELEASES)).toHaveLength(RELEASES.length);
    expect(releasePath(RELEASES[0])).toBe("/changelog/v0.3.0-beta.1");
  });

  it("describes a release as a BlogPosting with its breadcrumb", () => {
    expect(postingLd(RELEASES[1])).toMatchObject({ "@type": "BlogPosting", headline: "Local models", datePublished: "2026-02-01", description: "Run models on your own computer." });
    expect(postingLd(RELEASES[2])).not.toHaveProperty("articleBody");
    expect(breadcrumbLd("Home", "Changelog", RELEASES[1]).itemListElement.map((i) => i.position)).toEqual([1, 2, 3]);
    expect(itemListLd(RELEASES, "x").numberOfItems).toBe(RELEASES.length);
  });
});
