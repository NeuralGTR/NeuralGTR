/** Structured data in the page's HTML (docs/product/docs-site.md#search-engines-and-ai-assistants); `<` escaped so text can't end the tag. */
export function DocJsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
