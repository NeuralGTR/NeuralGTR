import { jsonLdText } from "./seo";

/** Structured data for search engines (components/site/seo.ts builds it). Rendered on the server, in the page's HTML. */
export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} />;
}
