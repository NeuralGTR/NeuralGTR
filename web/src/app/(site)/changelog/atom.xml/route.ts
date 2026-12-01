import { atomFeed } from "@/lib/changelog/changelog";
import { releasesOrNone } from "@/lib/server/changelog";

/** The changelog's Atom feed (docs/product/web.md#changelog): the releases, refreshed with the release list's cache. */
export async function GET() {
  return new Response(atomFeed(await releasesOrNone()), { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
}
