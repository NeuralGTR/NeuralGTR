import { atomFeed } from "@/lib/changelog/changelog";

/** The changelog's Atom feed (docs/product/web.md#changelog), built once at build time. */
export function GET() {
  return new Response(atomFeed(), { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
}
