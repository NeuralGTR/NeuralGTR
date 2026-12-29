import { llmsFullText } from "@/lib/docs/site-files";
import { docsUrl } from "@/lib/docs/url";
import { translator } from "@/lib/i18n/core";
import { publishedDocs } from "@/lib/server/docs/live";

/** Every docs page's whole text in one file (docs/product/docs-site.md#search-engines-and-ai-assistants). */
export async function GET() {
  const t = translator("docs");
  return new Response(llmsFullText(await publishedDocs(), docsUrl(), t("site.documentation")), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
