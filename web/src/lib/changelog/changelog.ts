/**
 * The public changelog (docs/product/web.md#changelog): the checked list of entries, their addresses, the inline
 * markup items may use, and the RSS and Atom feeds. Entries themselves are in entries.ts.
 */

import type { MetadataRoute } from "next";

import { translator } from "@/lib/i18n/core";
import { absoluteUrl } from "@/lib/site-url";

import { ENTRIES, type ChangelogEntry, type SectionKind } from "./entries";

export type { ChangelogEntry, SectionKind } from "./entries";

/** The order sections show in, on the page and in the feeds. */
export const SECTION_ORDER: SectionKind[] = ["new", "improved", "fixed"];

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(d: string): boolean {
  if (!DATE.test(d)) return false;
  const parsed = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(d);
}

/**
 * Checks the entries once, where they enter (the build fails on a bad one rather than publishing it): kebab-case
 * slugs that are unique, real dates, newest first, at least one non-empty section, and an `updated` date no
 * earlier than the release.
 */
export function checkEntries(entries: ChangelogEntry[]): ChangelogEntry[] {
  const seen = new Set<string>();
  entries.forEach((e, i) => {
    const where = `changelog entry ${i} (${e.slug})`;
    if (!SLUG.test(e.slug)) throw new Error(`${where}: slug must be kebab-case`);
    if (seen.has(e.slug)) throw new Error(`${where}: duplicate slug`);
    seen.add(e.slug);
    if (!validDate(e.date)) throw new Error(`${where}: date must be YYYY-MM-DD`);
    if (e.updated !== undefined && (!validDate(e.updated) || e.updated < e.date)) throw new Error(`${where}: updated must be a date on or after date`);
    if (i > 0 && e.date > entries[i - 1].date) throw new Error(`${where}: entries must be newest first`);
    if (!e.title.trim() || !e.summary.trim() || !e.version.trim()) throw new Error(`${where}: title, summary and version are required`);
    const items = SECTION_ORDER.flatMap((k) => e.sections[k] ?? []);
    if (items.length === 0 || items.some((t) => !t.trim())) throw new Error(`${where}: needs at least one item, none empty`);
  });
  return entries;
}

export const CHANGELOG: ChangelogEntry[] = checkEntries(ENTRIES);

export const entryBySlug = (slug: string) => CHANGELOG.find((e) => e.slug === slug);

export const entryPath = (e: ChangelogEntry) => `/changelog/${e.slug}`;

/** When an entry last changed, YYYY-MM-DD. */
export const lastModified = (e: ChangelogEntry) => e.updated ?? e.date;

/** When the changelog as a whole last changed: its newest change to any entry. */
export const changelogUpdated = (entries: ChangelogEntry[] = CHANGELOG) =>
  entries.map(lastModified).reduce((a, b) => (b > a ? b : a), "1970-01-01");

/** A YYYY-MM-DD date as a timestamp at midnight UTC (releases have no time of day). */
export const dateTime = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * Every entry's address with its last change, for the sitemap (app/sitemap.ts). `/changelog` itself is a site page in
 * the site map; its last change is `changelogUpdated()`.
 */
export function changelogSitemap(entries: ChangelogEntry[] = CHANGELOG): MetadataRoute.Sitemap {
  return entries.map((e) => ({ url: absoluteUrl(entryPath(e)), lastModified: dateTime(lastModified(e)), changeFrequency: "yearly", priority: 0.5 }));
}

export type Inline = { kind: "text" | "strong" | "code"; text: string };

/** An item's text as runs: `**bold**`, `` `code` `` and plain text. Anything else, unmatched markers included, is text. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let at = 0;
  for (const m of src.matchAll(re)) {
    if (m.index > at) out.push({ kind: "text", text: src.slice(at, m.index) });
    out.push(m[1] !== undefined ? { kind: "strong", text: m[1] } : { kind: "code", text: m[2] });
    at = m.index + m[0].length;
  }
  if (at < src.length) out.push({ kind: "text", text: src.slice(at) });
  return out;
}

/** An item without its markup, for JSON-LD and anywhere plain text is wanted. */
export const plainText = (src: string) => parseInline(src).map((r) => r.text).join("");

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const inlineHtml = (src: string) =>
  parseInline(src)
    .map((r) => (r.kind === "strong" ? `<strong>${escapeXml(r.text)}</strong>` : r.kind === "code" ? `<code>${escapeXml(r.text)}</code>` : escapeXml(r.text)))
    .join("");

/** An entry's body as HTML, for the feeds' content (escaped again by the feed as text). */
export function entryHtml(e: ChangelogEntry): string {
  const t = translator("changelog");
  const heading: Record<SectionKind, string> = { new: t("sections.new"), improved: t("sections.improved"), fixed: t("sections.fixed") };
  const parts = [`<p>${escapeXml(e.summary)}</p>`];
  if (e.image) parts.push(`<p><img src="${escapeXml(absoluteUrl(e.image.src))}" alt="${escapeXml(e.image.alt)}" width="${e.image.width}" height="${e.image.height}"></p>`);
  for (const k of SECTION_ORDER) {
    const items = e.sections[k];
    if (!items?.length) continue;
    parts.push(`<h2>${escapeXml(heading[k])}</h2><ul>${items.map((i) => `<li>${inlineHtml(i)}</li>`).join("")}</ul>`);
  }
  return parts.join("");
}

export const FEED_PATHS = { rss: "/changelog/rss.xml", atom: "/changelog/atom.xml" } as const;

/** RSS 2.0, newest first, every entry in full. */
export function rssFeed(entries: ChangelogEntry[] = CHANGELOG): string {
  const t = translator("changelog");
  const items = entries.map((e) => {
    const url = absoluteUrl(entryPath(e));
    return [
      "<item>",
      `<title>${escapeXml(e.title)}</title>`,
      `<link>${escapeXml(url)}</link>`,
      `<guid isPermaLink="true">${escapeXml(url)}</guid>`,
      `<pubDate>${dateTime(e.date).toUTCString()}</pubDate>`,
      `<description>${escapeXml(entryHtml(e))}</description>`,
      "</item>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "<channel>",
    `<title>${escapeXml(t("feedTitle"))}</title>`,
    `<link>${escapeXml(absoluteUrl("/changelog"))}</link>`,
    `<description>${escapeXml(t("metaDescription"))}</description>`,
    "<language>en</language>",
    `<lastBuildDate>${dateTime(changelogUpdated(entries)).toUTCString()}</lastBuildDate>`,
    `<atom:link href="${escapeXml(absoluteUrl(FEED_PATHS.rss))}" rel="self" type="application/rss+xml"/>`,
    ...items,
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}

/** Atom 1.0, newest first, every entry in full. */
export function atomFeed(entries: ChangelogEntry[] = CHANGELOG): string {
  const t = translator("changelog");
  const stamp = (d: string) => dateTime(d).toISOString();
  const items = entries.map((e) => {
    const url = absoluteUrl(entryPath(e));
    return [
      "<entry>",
      `<id>${escapeXml(url)}</id>`,
      `<title>${escapeXml(e.title)}</title>`,
      `<link rel="alternate" type="text/html" href="${escapeXml(url)}"/>`,
      `<published>${stamp(e.date)}</published>`,
      `<updated>${stamp(lastModified(e))}</updated>`,
      `<summary>${escapeXml(e.summary)}</summary>`,
      `<content type="html">${escapeXml(entryHtml(e))}</content>`,
      "</entry>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    `<id>${escapeXml(absoluteUrl("/changelog"))}</id>`,
    `<title>${escapeXml(t("feedTitle"))}</title>`,
    `<subtitle>${escapeXml(t("metaDescription"))}</subtitle>`,
    `<updated>${stamp(changelogUpdated(entries))}</updated>`,
    `<link rel="self" type="application/atom+xml" href="${escapeXml(absoluteUrl(FEED_PATHS.atom))}"/>`,
    `<link rel="alternate" type="text/html" href="${escapeXml(absoluteUrl("/changelog"))}"/>`,
    "<author><name>NeuralGTR</name></author>",
    `<icon>${escapeXml(absoluteUrl("/icon.png"))}</icon>`,
    ...items,
    "</feed>",
    "",
  ].join("\n");
}
