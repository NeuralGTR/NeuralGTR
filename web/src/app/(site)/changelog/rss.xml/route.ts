import { rssFeed } from "@/lib/changelog/changelog";
import { releasesOrNone } from "@/lib/server/changelog";

/** The changelog's RSS feed (docs/product/web.md#changelog): the releases, refreshed with the release list's cache. */
export async function GET() {
  return new Response(rssFeed(await releasesOrNone()), { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
