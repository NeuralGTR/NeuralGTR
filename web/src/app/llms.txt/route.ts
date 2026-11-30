import { llmsText } from "@/components/site/seo";

/** llms.txt (llmstxt.org): what NeuralGTR is and its public pages, for AI assistants (docs/product/web.md#search-engines-and-ai-crawlers). */
export function GET() {
  return new Response(llmsText(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
