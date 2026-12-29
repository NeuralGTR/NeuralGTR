import { searchIndex } from "@/lib/docs/site-files";
import { publishedDocs } from "@/lib/server/docs/live";

/** The search box's index, fetched once on first use (docs/product/docs-site.md#search). */
export async function GET() {
  return Response.json(searchIndex(await publishedDocs()), { headers: { "Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=86400" } });
}
