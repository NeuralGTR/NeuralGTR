/**
 * Structured data (schema.org JSON-LD) for the changelog pages (docs/product/web.md#changelog): the index is an
 * ItemList of releases, each release a BlogPosting, both with a BreadcrumbList.
 */

import { absoluteUrl } from "@/lib/site-url";

import { plainText, releasePath, summaryOf, type Release } from "./changelog";

/** The Organization the site layout describes in full (components/site/seo.ts, `siteJsonLd`), by its id. */
const PUBLISHER = { "@type": "Organization", "@id": absoluteUrl("/#organization"), name: "NeuralGTR", url: absoluteUrl("/") };

/** Home › Changelog (› release), with the names shown on the page. */
export function breadcrumbLd(home: string, changelog: string, release?: Release) {
  const items = [
    { name: home, item: absoluteUrl("/") },
    { name: changelog, item: absoluteUrl("/changelog") },
    ...(release ? [{ name: release.title, item: absoluteUrl(releasePath(release)) }] : []),
  ];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, ...it })),
  };
}

/** The index: every release, newest first. */
export function itemListLd(releases: Release[], name: string) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    url: absoluteUrl("/changelog"),
    numberOfItems: releases.length,
    itemListOrder: "https://schema.org/ItemListOrderDescending",
    itemListElement: releases.map((r, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(releasePath(r)), name: r.title })),
  };
}

/** One release as a BlogPosting; the body is its notes as plain text. */
export function postingLd(release: Release) {
  const url = absoluteUrl(releasePath(release));
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: release.title,
    ...(release.notes ? { description: summaryOf(release), articleBody: plainText(release.notes) } : {}),
    datePublished: release.date,
    dateModified: release.date,
    url,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    image: absoluteUrl(`${releasePath(release)}/og.png`),
    articleSection: "Changelog",
    inLanguage: "en",
    author: PUBLISHER,
    publisher: PUBLISHER,
  };
}
