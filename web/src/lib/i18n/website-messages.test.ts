import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { messagesFor } from "@/messages";

import { pickMessages, WEBSITE_CLIENT_MESSAGES } from "./website-messages";

/**
 * Contracts of the website's messages (docs/product/i18n.md#what-each-page-loads): the website's and docs site's
 * pages get only WEBSITE_CLIENT_MESSAGES, so every message their Client Components read must be in it, and none of
 * those components may import the catalogs (that would put every catalog in the pages' script again).
 */

const SRC = path.resolve(import.meta.dirname, "../..");
const ENTRIES = ["app/[locale]/(site)", "app/[locale]/docs", "app/[locale]/layout.tsx"].map((p) => path.join(SRC, p));

function files(dir: string): string[] {
  if (!statSync(dir).isDirectory()) return [dir];
  return readdirSync(dir).flatMap((f) => files(path.join(dir, f))).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."));
}

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) if (existsSync(base + ext) && statSync(base + ext).isFile()) return base + ext;
  return null;
}

/** Every module that ends up in the browser: Client Components and what they import (type-only imports excepted). */
function clientModules(): Set<string> {
  const client = new Set<string>();
  const seen = new Map<string, boolean>();
  const visit = (file: string, inClient: boolean) => {
    const src = readFileSync(file, "utf8");
    const isClient = inClient || /^["']use client["']/m.test(src.slice(0, 200));
    if (seen.get(file) === true || (seen.has(file) && !isClient)) return;
    seen.set(file, isClient);
    if (isClient) client.add(file);
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+"([^"]+)"/g)) {
      const next = resolve(file, m[1]);
      if (next) visit(next, isClient);
    }
  };
  for (const entry of ENTRIES.flatMap(files)) visit(entry, false);
  return client;
}

const CLIENT = clientModules();
const rel = (f: string) => path.relative(SRC, f);

describe("website messages", () => {
  it("covers every message the website's Client Components read", () => {
    const missing: string[] = [];
    for (const file of CLIENT)
      for (const m of readFileSync(file, "utf8").matchAll(/useTranslations\(\s*(?:"([\w.]*)")?\s*\)/g)) {
        const ns = m[1] ?? "";
        if (!WEBSITE_CLIENT_MESSAGES.some((p) => ns === p || ns.startsWith(`${p}.`))) missing.push(`${rel(file)}: "${ns}"`);
      }
    expect(missing).toEqual([]);
    expect(CLIENT.size).toBeGreaterThan(3);
  });

  it("keeps the catalogs out of the website's script", () => {
    const catalogs = [path.join(SRC, "messages/index.ts"), path.join(SRC, "lib/i18n/core.ts")];
    expect([...CLIENT].filter((f) => catalogs.includes(f)).map(rel)).toEqual([]);
  });

  it("picks each path with its messages, in the catalog's shape", () => {
    const all = messagesFor("en");
    const picked = pickMessages(all, WEBSITE_CLIENT_MESSAGES);
    expect(Object.keys(picked).sort()).toEqual(["common", "docs", "site", "ui"]);
    expect(picked.common).toEqual({ languageMenu: all.common.languageMenu });
    expect(picked.site).toEqual({ phoneMenu: all.site.phoneMenu, themeSwitch: all.site.themeSwitch, analyticsChoice: all.site.analyticsChoice, scenes: all.site.scenes, siteMap: all.site.siteMap });
    for (const p of WEBSITE_CLIENT_MESSAGES) expect(p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], picked)).toBeDefined();
  });
});
