import { llmsFullText } from "@/components/site/seo";

/** llms-full.txt: the website's text in one Markdown file, built from the same words as the pages. */
export function GET() {
  return new Response(llmsFullText(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
