import { llmsText } from "@/lib/docs/site-files";
import { docsUrl } from "@/lib/docs/url";
import { translator } from "@/lib/i18n/core";
import { publishedDocs, sectionLabels } from "@/lib/server/docs/live";

/** llms.txt for the docs (llmstxt.org): every page with a line about it (docs/product/docs-site.md#search-engines-and-ai-assistants). */
export async function GET() {
  const t = translator("docs");
  const text = llmsText(await publishedDocs(), docsUrl(), { title: t("site.documentation"), summary: t("site.heroLead"), sections: sectionLabels() });
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
