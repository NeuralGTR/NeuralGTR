import { robotsText } from "@/lib/docs/site-files";
import { docsUrl } from "@/lib/docs/url";

/** The docs host's robots.txt: every crawler, AI crawlers too (docs/product/docs-site.md#search-engines-and-ai-assistants). */
export function GET() {
  return new Response(robotsText(docsUrl()), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
