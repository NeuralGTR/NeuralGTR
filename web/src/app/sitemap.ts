import type { MetadataRoute } from "next";

import { SITE_UPDATED, siteMap } from "@/components/site/site-map";
import { changelogSitemap } from "@/lib/changelog/changelog";
import { languageAlternates, localePath } from "@/lib/i18n/routing";
import { releasesOrNone } from "@/lib/server/changelog";
import { absoluteUrl } from "@/lib/site-url";
import { DEFAULT_LOCALE, LOCALES } from "@/messages/locales";

/**
 * /sitemap.xml (docs/product/web.md#sitemap-and-sitelinks): every public page of the website, from siteMap(), at
 * NEURALGTR_SITE_URL, in every language, each entry naming the others (lib/i18n/routing.ts); one that is `englishOnly` once, as a
 * sitemap lists canonical addresses only. The app itself (/app, /login, /share/…) is left out on purpose: it isn't a page to find in
 * search. The docs site has its own sitemap on its own host.
 */

/**
 * More public pages that aren't the website's fixed pages (e.g. the changelog's entries): each source returns its
 * own sitemap entries with absolute URLs. Add a source here when such pages are added.
 */
const EXTRA_ENTRIES: (() => MetadataRoute.Sitemap | Promise<MetadataRoute.Sitemap>)[] = [async () => changelogSitemap(await releasesOrNone())];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const newestRelease = (await releasesOrNone())[0]?.date;
  const pages: MetadataRoute.Sitemap = siteMap().flatMap((p) =>
    (p.englishOnly ? [DEFAULT_LOCALE] : LOCALES).map((locale) => ({
      url: absoluteUrl(localePath(locale, p.path)),
      // The changelog's index changes with its newest release, not with the site's copy.
      lastModified: p.path === "/changelog" && newestRelease ? newestRelease : SITE_UPDATED,
      changeFrequency: p.changeFrequency,
      priority: p.priority,
      ...(!p.englishOnly && { alternates: { languages: languageAlternates(p.path, absoluteUrl) } }),
    })),
  );
  const extra = await Promise.all(EXTRA_ENTRIES.map((source) => source()));
  return [...pages, ...extra.flat()];
}
