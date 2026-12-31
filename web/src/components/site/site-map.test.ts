import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import sitemap from "@/app/sitemap";
import { parseReleases, releasePath } from "@/lib/changelog/changelog";
import { localePath } from "@/lib/i18n/routing";
import { siteUrl, SITE_URL } from "@/lib/site-url";
import { LOCALES } from "@/messages/locales";
import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { siteContent } from "./content";

import { trail } from "./breadcrumbs";
import { SITE_UPDATED, siteMap, siteNavigationJsonLd } from "./site-map";

// The changelog's releases come from GitHub (lib/server/changelog.ts); the sitemap tests answer with a recorded reply.
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
const RELEASES = parseReleases(RELEASES_REPLY);

const SITE_DIR = join(__dirname, "../../app/[locale]/(site)");

/** Every fixed page under app/[locale]/(site)/ as its address (dynamic segments like [slug] list their own entries). */
function pageFiles(dir = SITE_DIR, base = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!name.startsWith("[")) out.push(...pageFiles(full, `${base}/${name}`));
    } else if (name === "page.tsx") out.push(base || "/");
  }
  return out;
}

describe("siteMap", () => {
  const pages = siteMap();
  const paths = pages.map((p) => p.path);

  it("lists every page of the website, so a new page is never left out of the sitemap", () => {
    for (const p of pageFiles()) expect(paths, p).toContain(p);
  });

  it("lists only pages that exist, each once", () => {
    for (const p of paths) expect(existsSync(join(SITE_DIR, p, "page.tsx")), p).toBe(true);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("has every product page and every page the header and footer link", () => {
    const { PAGES, PRODUCTS } = siteContent();
    for (const p of PRODUCTS) expect(paths).toContain(`/products/${p.id}`);
    for (const p of PAGES) expect(paths).toContain(p.href);
    for (const p of ["/local-models", "/download", "/products/phone"]) expect(paths).toContain(p);
  });

  it("gives each page a label and a parent that is itself a page, and ranks the home page first", () => {
    for (const p of pages) {
      expect(p.label.trim(), p.path).not.toBe("");
      if (p.path !== "/") expect(paths, p.path).toContain(p.parent);
      expect(p.priority).toBeGreaterThan(0);
      expect(p.priority).toBeLessThanOrEqual(1);
    }
    expect(pages.find((p) => p.path === "/")).toMatchObject({ priority: 1, parent: undefined });
    for (const p of pages.filter((x) => x.path !== "/")) expect(p.priority).toBeLessThan(1);
  });
});

describe("trail", () => {
  const pages = siteMap();

  it("walks from the home page down to the page", () => {
    expect(trail("/products/desktop", pages).map((p) => p.path)).toEqual(["/", "/products", "/products/desktop"]);
    expect(trail("/privacy", pages).map((p) => p.path)).toEqual(["/", "/privacy"]);
  });

  it("is empty for a path that isn't a site page", () => {
    expect(trail("/app", pages)).toEqual([]);
    expect(trail("/products/nope", pages)).toEqual([]);
  });
});

describe("sitemap.xml", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(RELEASES_REPLY)));
    return () => vi.unstubAllGlobals();
  });

  it("lists every site page at the site's address, and nothing of the app", async () => {
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls).toContain(`${SITE_URL}/`);
    for (const p of siteMap()) expect(urls).toContain(`${SITE_URL}${p.path}`);
    for (const u of urls) expect(u.startsWith(`${SITE_URL}/`), u).toBe(true);
    for (const p of ["/app", "/login", "/account", "/admin", "/share", "/pair"]) expect(urls.some((u) => u.startsWith(`${SITE_URL}${p}`)), p).toBe(false);
    for (const e of entries.filter((x) => siteMap().some((p) => x.url === `${SITE_URL}${p.path}`))) {
      expect(e.lastModified).toBe(e.url === `${SITE_URL}/changelog` ? RELEASES[0].date : SITE_UPDATED);
      expect(e.priority).toBeGreaterThan(0);
    }
  });

  it("lists every release once, beside the changelog page", async () => {
    const urls = (await sitemap()).map((e) => e.url);
    for (const r of RELEASES) expect(urls).toContain(`${SITE_URL}${releasePath(r)}`);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("has a page in every language, but the changelog only where its translations send search engines: in English", async () => {
    const entries = await sitemap();
    const of = (path: string) => entries.filter((e) => LOCALES.some((l) => e.url === SITE_URL + localePath(l, path)));
    expect(of("/download")).toHaveLength(LOCALES.length);
    expect(of("/changelog").map((e) => [e.url, e.alternates])).toEqual([[`${SITE_URL}/changelog`, undefined]]);
  });

  it("dates the site's last change as a real day", () => {
    expect(SITE_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(SITE_UPDATED))).toBe(false);
  });
});

describe("siteNavigationJsonLd", () => {
  it("names every page but the home page, in order, with absolute addresses", () => {
    const pages = siteMap();
    const ld = siteNavigationJsonLd(pages, (p) => `https://example.com${p}`);
    expect(ld.itemListElement).toHaveLength(pages.length - 1);
    expect(ld.itemListElement[0]).toMatchObject({ "@type": "SiteNavigationElement", position: 1 });
    expect(ld.itemListElement.map((i) => i.url)).not.toContain("https://example.com/");
  });
});

describe("siteUrl", () => {
  it("takes NEURALGTR_SITE_URL without a trailing slash, and falls back to neuralgtr.com", () => {
    expect(siteUrl("https://ai.example.com/")).toBe("https://ai.example.com");
    expect(siteUrl(undefined)).toBe("https://neuralgtr.com");
    expect(siteUrl("  ")).toBe("https://neuralgtr.com");
    expect(siteUrl("example.com")).toBe("https://neuralgtr.com");
    expect(siteUrl("https://example.com/sub")).toBe("https://neuralgtr.com");
  });
});
