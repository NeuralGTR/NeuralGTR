import type { MetadataRoute } from "next";

import { translator } from "@/lib/i18n/core";
import { DEFAULT_LOCALE, type Locale } from "@/messages";

import { siteContent } from "./content";

/**
 * Every public page of the website (docs/product/web.md#sitemap-and-sitelinks), built from the same lists the header,
 * footer and phone menu link (`PAGES` and `PRODUCTS` in content.ts), so a page added there is in the sitemap, the
 * breadcrumbs and the navigation's structured data too. A page under app/[locale]/(site)/ that isn't here fails
 * site-map.test.ts.
 */

export type ChangeFrequency = NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;

export interface SitePage {
  path: string;
  label: string;
  /** The page one level up, for breadcrumbs; none for the home page. */
  parent?: string;
  /** 0 to 1: how important the page is within this site, for search engines. */
  priority: number;
  changeFrequency: ChangeFrequency;
  /**
   * Its translations name the English page as their canonical one, as release notes are written in English only: search
   * engines get that page alone.
   */
  englishOnly?: boolean;
}

/**
 * When the website's words last changed: the sitemap's `lastModified`. Bump it with any change to the site's copy
 * (messages/en/site.json) or its pages, so search engines come back for them.
 */
export const SITE_UPDATED = "2026-12-31";

/** The pages that should stand out as sitelinks under a search result rank above the rest. */
const PRIORITY: Record<string, number> = {
  "/": 1,
  "/download": 0.9,
  "/local-models": 0.9,
  "/products": 0.9,
  "/products/desktop": 0.9,
  "/products/code": 0.9,
  "/products/local-anywhere": 0.9,
  "/privacy": 0.8,
  "/how-it-works": 0.8,
};

export function siteMap(locale: Locale = DEFAULT_LOCALE): SitePage[] {
  const { PAGES, PRODUCTS } = siteContent(locale);
  const t = translator("site", locale);
  const page = (path: string, label: string, parent?: string, changeFrequency: ChangeFrequency = "monthly"): SitePage => ({
    path,
    label,
    parent,
    priority: PRIORITY[path] ?? (parent === "/products" ? 0.8 : 0.7),
    changeFrequency,
    ...(path === "/changelog" && { englishOnly: true }),
  });
  return [
    page("/", t("siteMap.home"), undefined, "weekly"),
    ...PAGES.map((p) => page(p.href, p.label, "/", p.href === "/download" || p.href === "/changelog" ? "weekly" : "monthly")),
    ...PRODUCTS.map((p) => page(`/products/${p.id}`, p.name, "/products")),
  ];
}

/**
 * The site's navigation as SiteNavigationElement structured data (the site layout): the pages the header, its Products
 * menu and the footer link, with the names they show, so search engines can tell the main pages apart.
 */
export function siteNavigationJsonLd(pages: SitePage[], url: (path: string) => string) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: pages
      .filter((p) => p.parent)
      .map((p, i) => ({ "@type": "SiteNavigationElement", position: i + 1, name: p.label, url: url(p.path) })),
  };
}
