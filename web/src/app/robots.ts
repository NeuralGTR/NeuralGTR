import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { robotsFor } from "@/components/site/seo";
import { requestSurface } from "@/lib/server/request-surface";

/** robots.txt: every crawler, AI ones included, may read the website; never the app or signed-in pages (docs/product/web.md#search-engines-and-ai-crawlers). */
export default async function robots(): Promise<MetadataRoute.Robots> {
  // Per request, not at build time: the admin console's host answers "crawl nothing" from the same build.
  await connection();
  return robotsFor(await requestSurface());
}
