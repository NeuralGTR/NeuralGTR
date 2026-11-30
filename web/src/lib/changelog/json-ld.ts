/**
 * Structured data (schema.org JSON-LD) for the changelog pages (docs/product/web.md#changelog): the index is an
 * ItemList of releases, each release a BlogPosting, both with a BreadcrumbList.
 */

import { absoluteUrl } from "@/lib/site-url";

import { entryPath, lastModified, plainText, SECTION_ORDER, type ChangelogEntry } from "./changelog";

/** The Organization the site layout describes in full (components/site/seo.ts, `siteJsonLd`), by its id. */
const PUBLISHER = { "@type": "Organization", "@id": absoluteUrl("/#organization"), name: "NeuralGTR", url: absoluteUrl("/") };

/** Home › Changelog (› entry), with the names shown on the page. */
export function breadcrumbLd(home: string, changelog: string, entry?: ChangelogEntry) {
  const items = [
    { name: home, item: absoluteUrl("/") },
    { name: changelog, item: absoluteUrl("/changelog") },
    ...(entry ? [{ name: entry.title, item: absoluteUrl(entryPath(entry)) }] : []),
  ];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, ...it })),
  };
}

/** The index: every release, newest first. */
export function itemListLd(entries: ChangelogEntry[], name: string) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    url: absoluteUrl("/changelog"),
    numberOfItems: entries.length,
    itemListOrder: "https://schema.org/ItemListOrderDescending",
    itemListElement: entries.map((e, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(entryPath(e)), name: e.title })),
  };
}

/** One release as a BlogPosting; the body is the items as plain text. */
export function postingLd(entry: ChangelogEntry) {
  const url = absoluteUrl(entryPath(entry));
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: entry.title,
    description: entry.summary,
    articleBody: SECTION_ORDER.flatMap((k) => entry.sections[k] ?? []).map(plainText).join("\n"),
    datePublished: entry.date,
    dateModified: lastModified(entry),
    url,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    image: absoluteUrl(`${entryPath(entry)}/og.png`),
    articleSection: "Changelog",
    inLanguage: "en",
    author: PUBLISHER,
    publisher: PUBLISHER,
  };
}
