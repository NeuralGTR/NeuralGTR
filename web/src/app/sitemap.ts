import type { MetadataRoute } from "next";

import { SITE_UPDATED, siteMap } from "@/components/site/site-map";
import { changelogSitemap } from "@/lib/changelog/changelog";
import { releasesOrNone } from "@/lib/server/changelog";
import { absoluteUrl } from "@/lib/site-url";

/**
 * /sitemap.xml (docs/product/web.md#sitemap-and-sitelinks): every public page of the website, from siteMap(), at
 * NEURALGTR_SITE_URL. The app itself (/app, /login, /share/…) is left out on purpose: it isn't a page to find in
 * search. The docs site has its own sitemap on its own host.
 */

/**
 * More public pages that aren't the website's fixed pages (e.g. the changelog's entries): each source returns its
 * own sitemap entries with absolute URLs. Add a source here when such pages are added.
 */
const EXTRA_ENTRIES: (() => MetadataRoute.Sitemap | Promise<MetadataRoute.Sitemap>)[] = [async () => changelogSitemap(await releasesOrNone())];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const newestRelease = (await releasesOrNone())[0]?.date;
  const pages: MetadataRoute.Sitemap = siteMap().map((p) => ({
    url: absoluteUrl(p.path),
    // The changelog's index changes with its newest release, not with the site's copy.
    lastModified: p.path === "/changelog" && newestRelease ? newestRelease : SITE_UPDATED,
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));
  const extra = await Promise.all(EXTRA_ENTRIES.map((source) => source()));
  return [...pages, ...extra.flat()];
}
