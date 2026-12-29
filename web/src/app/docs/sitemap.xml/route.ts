import { sitemapXml } from "@/lib/docs/site-files";
import { docsUrl } from "@/lib/docs/url";
import { publishedDocs } from "@/lib/server/docs/live";

/** The docs host's sitemap (docs/product/docs-site.md#search-engines-and-ai-assistants). */
export async function GET() {
  return new Response(sitemapXml(await publishedDocs(), docsUrl()), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=86400" },
  });
}
