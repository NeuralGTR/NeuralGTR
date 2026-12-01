import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import type { DocSection } from "@/lib/docs/pages";
import { translator } from "@/lib/i18n/core";

import { livePages } from "./store";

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

/** The sidebar groups' names (`docs.sections.*`), for the pages, llms.txt and the search results. */
export function sectionLabels(): Record<DocSection, string> {
  const t = translator("docs");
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
