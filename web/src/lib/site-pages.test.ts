import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { isSitePage } from "./site-pages";

const SITE_DIR = join(__dirname, "../app/[locale]/(site)");

/** Every page under app/[locale]/(site)/ as its address. */
function sitePages(dir = SITE_DIR, base = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sitePages(full, `${base}/${name}`));
    else if (name === "page.tsx") out.push(base || "/");
  }
  return out;
}

describe("isSitePage", () => {
  it("covers every page of the website, so a new one isn't treated as an app page", () => {
    const pages = sitePages();
    expect(pages.length).toBeGreaterThan(5);
    for (const p of pages) expect(isSitePage(p), p).toBe(true);
  });

  it("leaves out the app and look-alike paths", () => {
    for (const p of ["/app", "/app/code", "/account", "/admin", "/login", "/link", "/pair", "/share/x", "/api/models", "/featuresx"]) expect(isSitePage(p), p).toBe(false);
  });
});
