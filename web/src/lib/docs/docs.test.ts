import { describe, expect, it } from "vitest";

import { consolePath, parseConsolePath } from "@/lib/admin-routes";
import { can } from "@/lib/accounts/permissions";
import { docsRoute, productOnly, routeFor } from "@/lib/surface";

import { checkSlug, headingsOf, localizePages, newDocTemplate, parseDoc, staleReasons, textHash, translationSource, type DocPage } from "./pages";
import { loadingAttempt, searchDocs, searchIndexTransition, type SearchEntry, type SearchIndexState } from "./search";
import { llmsFullText, llmsText, neighbours, robotsText, searchIndex, sitemapXml } from "./site-files";
import { docsPageUrl, docsUrl, isDocsHost } from "./url";

const page = (over = "") =>
  `---\ntitle: Local models\ndescription: Run a model on your own computer.\nsection: models\norder: 0\nreviewed: 2026-11-30\nsources: docs/product/local-models.md\n---\n\nIntro.\n\n## Picking a size\n\nText.\n\n### On a Mac\n\nMore.\n${over}`;

describe("docs addresses", () => {
  it("reads the docs host and builds page URLs", () => {
    expect(docsUrl(undefined)).toBe("https://docs.neuralgtr.com");
    expect(docsUrl("https://docs.example.com/")).toBe("https://docs.example.com");
    expect(docsUrl("not a url")).toBe("https://docs.neuralgtr.com");
    expect(docsPageUrl(null, "https://d.io")).toBe("https://d.io/");
    expect(docsPageUrl("faq", "https://d.io")).toBe("https://d.io/faq");
    expect(isDocsHost("docs.neuralgtr.com", "https://docs.neuralgtr.com")).toBe(true);
    expect(isDocsHost("docs.localhost:3000")).toBe(true);
    expect(isDocsHost("neuralgtr.com", "https://docs.neuralgtr.com")).toBe(false);
    expect(isDocsHost("docs.localhost.evil.com")).toBe(false);
    expect(isDocsHost(null)).toBe(false);
  });

  it("routes the docs host: pages, its own files, nothing else", () => {
    expect(docsRoute("/")).toEqual({ action: "rewrite", to: "/docs" });
    expect(docsRoute("/local-models")).toEqual({ action: "rewrite", to: "/docs/local-models" });
    expect(docsRoute("/sitemap.xml")).toEqual({ action: "rewrite", to: "/docs/sitemap.xml" });
    expect(docsRoute("/robots.txt")).toEqual({ action: "rewrite", to: "/docs/robots.txt" });
    expect(docsRoute("/llms.txt")).toEqual({ action: "rewrite", to: "/docs/llms.txt" });
    expect(docsRoute("/docs/faq")).toEqual({ action: "redirect", to: "/faq" });
    expect(docsRoute("/docs")).toEqual({ action: "redirect", to: "/" });
    for (const p of ["/app", "/api/admin/docs", "/admin", "/login", "/api/chat", "/a/b", "/Upper"]) expect(docsRoute(p)).toEqual({ action: "404" });
    expect(routeFor("docs", "/faq")).toEqual(docsRoute("/faq"));
    expect(routeFor("app", "/docs/faq")).toEqual({ action: "redirect", to: "https://docs.neuralgtr.com/faq" });
    expect(routeFor("all", "/docs/faq")).toEqual({ action: "serve" });
    expect(productOnly("docs")).toBe(true);
  });

  it("gives the console a Docs section with page editors", () => {
    expect(parseConsolePath(["docs"])).toEqual({ section: "docs" });
    expect(parseConsolePath(["docs", "local-models"])).toEqual({ section: "docs", docSlug: "local-models" });
    expect(parseConsolePath(["docs", "../x"])).toBeNull();
    expect(consolePath("/admin", { section: "docs", docSlug: "faq" })).toBe("/admin/docs/faq");
    expect(can("viewer", "docs.view")).toBe(true);
    expect(can("support", "docs.manage")).toBe(false);
    expect(can("moderator", "docs.manage")).toBe(false);
    expect(can("admin", "docs.manage")).toBe(true);
  });
});

describe("docs pages", () => {
  it("parses front matter and refuses bad pages with a plain reason", () => {
    const p = parseDoc(page());
    expect(p.ok && p.meta).toEqual({
      title: "Local models",
      description: "Run a model on your own computer.",
      section: "models",
      order: 0,
      reviewed: "2026-11-30",
      sources: ["docs/product/local-models.md"],
      translated: null,
    });
    const bad = (text: string) => {
      const r = parseDoc(text);
      return r.ok ? null : r.error;
    };
    expect(bad("no front matter")).toMatch(/front matter/);
    expect(bad(page().replace("section: models", "section: nope"))).toMatch(/section/);
    expect(bad(page().replace("reviewed: 2026-11-30", "reviewed: 30/11/2026"))).toMatch(/YYYY-MM-DD/);
    expect(bad(page().replace("order: 0", "order: x"))).toMatch(/order/);
    expect(bad(page().replace("title: Local models", "colour: red"))).toMatch(/Unknown/);
    expect(bad(page("\n# A second title\n"))).toMatch(/# title/);
    expect(bad(page("\n```\n# in code is fine\n```\n"))).toBeNull();
    expect(bad(newDocTemplate("2026-11-30"))).toBeNull();
    expect(bad(page().replace("order: 0", "order: 0\ntranslated: 0123456789abcdef"))).toBeNull();
    expect(bad(page().replace("order: 0", "order: 0\ntranslated: yesterday"))).toMatch(/fingerprint/);
  });

  it("finds headings with unique anchors", () => {
    const p = parseDoc(page("\n## Picking a size\n\nAgain.\n"));
    if (!p.ok) throw new Error(p.error);
    expect(headingsOf(p.body)).toEqual([
      { depth: 2, id: "picking-a-size", text: "Picking a size" },
      { depth: 3, id: "on-a-mac", text: "On a Mac" },
      { depth: 2, id: "picking-a-size-1", text: "Picking a size" },
    ]);
  });

  it("checks slugs", () => {
    expect(checkSlug("exporting-chats")).toBeNull();
    for (const s of ["Upper", "a/b", "-x", "", "sitemap", "api", 5]) expect(checkSlug(s)).not.toBeNull();
  });

  it("says why a page may be stale", () => {
    const meta = { reviewed: "2026-11-30", sources: ["docs/product/web.md#voice"] };
    expect(staleReasons(meta, { today: "2026-12-01", sourceDates: { "docs/product/web.md": "2026-11-29" } })).toEqual([]);
    expect(staleReasons(meta, { today: "2026-12-01", sourceDates: { "docs/product/web.md": "2026-12-01" } })).toEqual(["source-changed"]);
    expect(staleReasons(meta, { today: "2027-03-15", sourceDates: {} })).toEqual(["review-old"]);
    expect(staleReasons({ reviewed: null, sources: [] }, { today: "2026-12-01", sourceDates: {}, repoChanged: true })).toEqual(["never-reviewed", "repo-changed"]);
  });

  it("fingerprints text stably", () => {
    expect(textHash("a")).toBe(textHash("a"));
    expect(textHash("a")).not.toBe(textHash("b"));
    expect(textHash("x")).toMatch(/^[0-9a-f]{16}$/);
  });
});

const doc = (slug: string, section: DocPage["section"], title: string, body: string, reviewed: string | null = "2026-11-30"): DocPage => ({
  slug,
  section,
  title,
  body,
  reviewed,
  description: `About ${title.toLowerCase()}.`,
  order: 0,
  sources: [],
  translated: null,
});
const PAGES = [doc("getting-started", "start", "Getting started", "Hello.\n\n## Sign in\n\nNo account needed."), doc("memory", "features", "Memory", "## Forgetting\n\nAsk it to forget.", "2026-12-02")];

describe("translated pages", () => {
  const [start, memory] = PAGES;
  const german = (page: DocPage, over: Partial<DocPage> = {}): DocPage => ({ ...page, title: `${page.title} (de)`, body: `${page.body} (de)`, translated: translationSource(page), ...over });

  it("show the translation where there is one and the English page elsewhere, in the English order", () => {
    const shown = localizePages(PAGES, new Map([["memory", german(memory, { section: "help", order: 9 })]]), "de");
    expect(shown.map((p) => [p.slug, p.title, p.lang, p.outdated, p.section, p.order])).toEqual([
      ["getting-started", "Getting started", "en", false, "start", 0],
      ["memory", "Memory (de)", "de", false, "features", 0],
    ]);
  });

  it("are out of date once the English title, description or text changes", () => {
    const translations = new Map([["getting-started", german(start)]]);
    for (const changed of [{ title: "Start" }, { description: "New." }, { body: `${start.body}\n\nMore.` }]) {
      expect(localizePages([{ ...start, ...changed }], translations, "de")[0].outdated).toBe(true);
    }
    // The review date and sources aren't part of what was translated.
    expect(localizePages([{ ...start, reviewed: "2027-01-01", sources: ["docs/product/web.md"] }], translations, "de")[0].outdated).toBe(false);
  });

  it("without a source line are out of date", () => {
    expect(localizePages([start], new Map([["getting-started", german(start, { translated: null })]]), "de")[0].outdated).toBe(true);
  });
});

describe("docs search", () => {
  const index: SearchEntry[] = searchIndex(PAGES);

  it("matches word starts, best first, and links to the heading", () => {
    expect(searchDocs(index, "mem")[0]).toMatchObject({ slug: "memory", heading: null });
    const hit = searchDocs(index, "forget")[0];
    expect(hit).toMatchObject({ slug: "memory", heading: { id: "forgetting", text: "Forgetting" } });
    expect(searchDocs(index, "account")[0].slug).toBe("getting-started");
    expect(searchDocs(index, "emory")).toEqual([]);
    expect(searchDocs(index, "memory banana")).toEqual([]);
    expect(searchDocs(index, " ")).toEqual([]);
    expect(searchDocs(index, "(.*")).toEqual([]);
  });

  it("loads the index once, retries after a failure and ignores stale results", () => {
    let s: SearchIndexState = { status: "idle" };
    s = searchIndexTransition(s, { type: "load" });
    expect(loadingAttempt(s)).toBe(1);
    expect(searchIndexTransition(s, { type: "load" })).toBe(s);
    s = searchIndexTransition(s, { type: "failed", attempt: 1 });
    expect(s).toEqual({ status: "failed", attempt: 1 });
    s = searchIndexTransition(s, { type: "load" });
    expect(loadingAttempt(s)).toBe(2);
    expect(searchIndexTransition(s, { type: "loaded", attempt: 1, index })).toBe(s);
    s = searchIndexTransition(s, { type: "loaded", attempt: 2, index });
    expect(s.status).toBe("ready");
    expect(searchIndexTransition(s, { type: "failed", attempt: 2 })).toBe(s);
  });
});

describe("files for search engines and assistants", () => {
  const base = "https://d.io";

  it("welcomes every crawler and points at the sitemap", () => {
    expect(robotsText(base)).toBe("User-agent: *\nAllow: /\n\nSitemap: https://d.io/sitemap.xml\n");
  });

  it("lists every page with its review day", () => {
    const xml = sitemapXml(PAGES, base);
    expect(xml).toContain("<url><loc>https://d.io/</loc><lastmod>2026-12-02</lastmod></url>");
    expect(xml).toContain("<url><loc>https://d.io/getting-started</loc><lastmod>2026-11-30</lastmod></url>");
    expect(xml).toContain("<url><loc>https://d.io/memory</loc><lastmod>2026-12-02</lastmod></url>");
  });

  it("writes llms.txt by section and llms-full.txt with pages' headings under their titles", () => {
    const txt = llmsText(PAGES, base, { title: "Docs", summary: "How to use it.", sections: { start: "Start here", features: "Features" } });
    expect(txt).toContain("# Docs\n\n> How to use it.\n\n## Start here\n\n- [Getting started](https://d.io/getting-started): About getting started.");
    expect(txt.indexOf("## Start here")).toBeLessThan(txt.indexOf("## Features"));
    const full = llmsFullText(PAGES, base, "Docs");
    expect(full).toContain("## Memory\n\nSource: https://d.io/memory");
    expect(full).toContain("### Forgetting");
  });

  it("links each page to its neighbours", () => {
    expect(neighbours(PAGES, "getting-started")).toEqual({ prev: null, next: PAGES[1] });
    expect(neighbours(PAGES, "memory")).toEqual({ prev: PAGES[0], next: null });
  });
});
