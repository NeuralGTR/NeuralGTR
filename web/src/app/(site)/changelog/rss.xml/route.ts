import { rssFeed } from "@/lib/changelog/changelog";

/** The changelog's RSS feed (docs/product/web.md#changelog), built once at build time. */
export function GET() {
  return new Response(rssFeed(), { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
