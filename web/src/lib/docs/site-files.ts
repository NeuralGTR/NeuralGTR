/**
 * What the docs site gives search engines and AI assistants (docs/product/docs-site.md#search-engines-and-ai-assistants):
 * its robots.txt, sitemap, llms.txt and llms-full.txt, plus the search index the page loads. Pure, from the published
 * pages and the docs site's address, so the routes stay thin and the tests read the real output.
 */

import { bodyText, DOC_SECTIONS, headingsOf, type DocPage } from "./pages";
import type { SearchEntry } from "./search";
import { docsPageUrl } from "./url";

/** Every crawler is welcome, AI crawlers included: the docs are public and meant to be found and quoted. */
export function robotsText(base: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The home and every page; a page's last change is its review day. */
export function sitemapXml(pages: DocPage[], base: string): string {
  const newest = pages.reduce<string | null>((a, p) => (p.reviewed && (!a || p.reviewed > a) ? p.reviewed : a), null);
  const entry = (loc: string, day: string | null) => `  <url><loc>${xml(loc)}</loc>${day ? `<lastmod>${day}</lastmod>` : ""}</url>`;
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    entry(docsPageUrl(null, base), newest),
    ...pages.map((p) => entry(docsPageUrl(p.slug, base), p.reviewed)),
    `</urlset>`,
    "",
  ].join("\n");
}

/** llms.txt (llmstxt.org): a title, a one-line summary, then each section's pages as links with their descriptions. */
export function llmsText(pages: DocPage[], base: string, text: { title: string; summary: string; sections: Record<string, string> }): string {
  const out = [`# ${text.title}`, "", `> ${text.summary}`, ""];
  for (const s of DOC_SECTIONS) {
    const inSection = pages.filter((p) => p.section === s);
    if (!inSection.length) continue;
    out.push(`## ${text.sections[s] ?? s}`, "", ...inSection.map((p) => `- [${p.title}](${docsPageUrl(p.slug, base)}): ${p.description}`), "");
  }
  out.push(`Every page's whole text is at ${base}/llms-full.txt.`, "");
  return out.join("\n");
}

/** Every page's Markdown in one file, for assistants that read the docs whole. */
export function llmsFullText(pages: DocPage[], base: string, title: string): string {
  return [`# ${title}`, "", ...pages.map((p) => `## ${p.title}\n\nSource: ${docsPageUrl(p.slug, base)}\n\n${p.description}\n\n${p.body.replace(/^(#{2,5}) /gm, "#$1 ")}\n`)].join("\n");
}

/** The search box's index: titles, headings, descriptions and the text with its Markdown marks dropped. */
export function searchIndex(pages: DocPage[]): SearchEntry[] {
  return pages.map((p) => ({
    slug: p.slug,
    title: p.title,
    description: p.description,
    section: p.section,
    headings: headingsOf(p.body).map(({ id, text }) => ({ id, text })),
    text: bodyText(p.body).replace(/```[\s\S]*?```/g, " ").replace(/\s+/g, " "),
  }));
}

/** The page before and after one, in sidebar order. */
export function neighbours(pages: DocPage[], slug: string): { prev: DocPage | null; next: DocPage | null } {
  const i = pages.findIndex((p) => p.slug === slug);
  return { prev: i > 0 ? pages[i - 1] : null, next: i >= 0 && i < pages.length - 1 ? pages[i + 1] : null };
}
