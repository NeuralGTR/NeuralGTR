import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { localizePages, type DocSection, type ShownDocPage } from "@/lib/docs/pages";
import { translator } from "@/lib/i18n/core";
import { DEFAULT_LOCALE, type Locale } from "@/messages/locales";

import { livePages, translatedPages } from "./store";

/** The cache tag of everything the docs site renders; publishing in the console revalidates it. */
export const DOCS_TAG = "docs";

/**
 * The published pages, cached (docs/product/docs-site.md#serving): the pages are built ahead as static HTML, and a
 * change in the console shows at once on the process that made it (`revalidateTag`) and within five minutes on others.
 */
export async function publishedDocs() {
  "use cache";
  cacheTag(DOCS_TAG);
  cacheLife({ stale: 60, revalidate: 300, expire: 86_400 });
  return livePages();
}

/**
 * The published pages as the docs in one language show them: translated where a translation exists, English otherwise
 * (docs/product/docs-site.md#translations). Cached like `publishedDocs`.
 */
export async function docsIn(locale: Locale): Promise<ShownDocPage[]> {
  "use cache";
  cacheTag(DOCS_TAG);
  cacheLife({ stale: 60, revalidate: 300, expire: 86_400 });
  const pages = await livePages();
  return locale === DEFAULT_LOCALE ? localizePages(pages, new Map(), locale) : localizePages(pages, translatedPages(locale), locale);
}

/** The sidebar groups' names (`docs.sections.*`) in a UI language, for the pages, llms.txt and the search results. */
export function sectionLabels(locale: Locale = DEFAULT_LOCALE): Record<DocSection, string> {
  const t = translator("docs", locale);
  return {
    start: t("sections.start"),
    apps: t("sections.apps"),
    models: t("sections.models"),
    features: t("sections.features"),
    code: t("sections.code"),
    privacy: t("sections.privacy"),
    help: t("sections.help"),
  };
}
