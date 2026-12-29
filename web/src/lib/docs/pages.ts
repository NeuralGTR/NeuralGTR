/**
 * The docs site's pages as data (docs/product/docs-site.md#content): one Markdown text with a short front matter, the
 * same format for pages in the repository (web/content/docs/) and pages staff write in the admin console. Pure and
 * shared by the server, the console's preview and the tests.
 */

// With its extension, so scripts/docs-translations.mts can run this file in Node.
import { isSlug, RESERVED_SLUGS } from "./url.ts";

/** The sidebar's groups, in order. Their names are UI text (`docs.sections.<id>`). */
export const DOC_SECTIONS = ["start", "apps", "models", "features", "code", "privacy", "help"] as const;
export type DocSection = (typeof DOC_SECTIONS)[number];

export interface DocMeta {
  title: string;
  description: string;
  section: DocSection;
  /** Place in its section (smaller first). */
  order: number;
  /** The day someone last checked the page against the app (YYYY-MM-DD), or null. */
  reviewed: string | null;
  /** The internal docs the page was written from (`docs/product/desktop.md`); a change to one makes it stale. */
  sources: string[];
  /**
   * A translated page only (web/content/docs/<locale>/): the fingerprint of the English page it was translated from
   * (`translationSource`). When the English page changes, the translation is shown with a notice that it may be out of
   * date (docs/product/docs-site.md#translations).
   */
  translated: string | null;
}

export interface DocPage extends DocMeta {
  slug: string;
  body: string;
}

export const MAX_DOC_CHARS = 200_000;

/** Front matter keys, each `key: value` on its own line between `---` lines. */
const KEYS = new Set(["title", "description", "section", "order", "reviewed", "sources", "translated"]);

export type Parsed = { ok: true; meta: DocMeta; body: string } | { ok: false; error: string };

/**
 * Reads a page's Markdown. Every problem is a plain sentence the console shows next to the editor, so a bad page is
 * never saved or published (validated once, here, at the boundary).
 */
export function parseDoc(text: string): Parsed {
  if (text.length > MAX_DOC_CHARS) return { ok: false, error: `The page is longer than ${MAX_DOC_CHARS} characters.` };
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { ok: false, error: "The page must start with front matter between two --- lines." };
  const fields: Record<string, string> = {};
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf(":");
    const key = i > 0 ? line.slice(0, i).trim() : "";
    if (!KEYS.has(key)) return { ok: false, error: `Unknown front matter line: "${line.slice(0, 60)}".` };
    fields[key] = line.slice(i + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  const title = fields.title ?? "";
  const description = fields.description ?? "";
  if (!title || title.length > 90) return { ok: false, error: "The title is needed, at most 90 characters." };
  if (!description || description.length > 200) return { ok: false, error: "The description is needed, at most 200 characters (search results show about 155)." };
  const section = fields.section as DocSection;
  if (!(DOC_SECTIONS as readonly string[]).includes(section)) return { ok: false, error: `The section must be one of: ${DOC_SECTIONS.join(", ")}.` };
  const order = fields.order === undefined ? 100 : Number(fields.order);
  if (!Number.isInteger(order) || order < 0 || order > 1000) return { ok: false, error: "The order must be a whole number from 0 to 1000." };
  const reviewed = fields.reviewed || null;
  if (reviewed !== null && !isIsoDay(reviewed)) return { ok: false, error: "The reviewed date must be written YYYY-MM-DD." };
  const sources = (fields.sources ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (sources.some((s) => !/^docs\/[\w./-]+\.md(#[\w-]+)?$/.test(s))) return { ok: false, error: "Sources are paths like docs/product/web.md, separated by commas." };
  const translated = fields.translated || null;
  if (translated !== null && !/^[0-9a-f]{16}$/.test(translated)) return { ok: false, error: "The translated line is the English page's fingerprint: 16 characters 0-9 and a-f." };
  const body = text.slice(m[0].length).trim();
  if (!body) return { ok: false, error: "The page has no text." };
  if (/^#\s/m.test(stripCode(body))) return { ok: false, error: "Leave out the # title line: the page's title is shown above the text. Start sections with ##." };
  return { ok: true, meta: { title, description, section, order, reviewed, sources, translated }, body };
}

/** A new page's starting text in the console: valid as it is, so it can be saved, then filled in. */
export function newDocTemplate(today: string): string {
  return `---\ntitle: New page\ndescription: What this page helps with, in one sentence.\nsection: features\norder: 100\nreviewed: ${today}\nsources: \n---\n\nWhat this page helps with, in a sentence or two.\n\n## First steps\n\n`;
}

export function isIsoDay(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function checkSlug(slug: unknown): string | null {
  if (!isSlug(slug)) return "The address must be lowercase words joined by -, at most 80 characters.";
  if (RESERVED_SLUGS.has(slug)) return "That address is taken by the docs site itself.";
  return null;
}

/** The body without fenced code, so `#` lines inside code aren't read as headings. */
function stripCode(md: string): string {
  return md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
}

/** A heading's anchor: GitHub-style (lowercase, spaces to -, punctuation dropped). */
export function headingId(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-") || "section"
  );
}

/** A heading's text as shown (inline Markdown left out): `` `ngtr` `` → ngtr, `[a](b)` → a. */
export function plainText(md: string): string {
  return md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .trim();
}

export interface Heading {
  depth: 2 | 3;
  text: string;
  id: string;
}

/**
 * The page's ## and ### headings with their anchors, for the table of contents. A repeated heading gets `-1`, `-2`
 * like GitHub; `withIds` below gives the rendered headings the same ids in the same order.
 */
export function headingsOf(body: string): Heading[] {
  const seen = new Map<string, number>();
  const out: Heading[] = [];
  for (const line of stripCode(body).split("\n")) {
    const m = /^(##|###)\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const text = plainText(m[2]);
    out.push({ depth: m[1].length as 2 | 3, text, id: uniqueId(headingId(text), seen) });
  }
  return out;
}

export function uniqueId(base: string, seen: Map<string, number>): string {
  const n = seen.get(base) ?? 0;
  seen.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

/** The page as plain text (for search and llms-full.txt): Markdown marks dropped, code kept. */
export function bodyText(body: string): string {
  return body
    .replace(/^#{2,6}\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A short, stable fingerprint of a text (two 32-bit FNV-1a passes with different seeds, as hex): enough to tell that a repo page changed. */
export function textHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** What a translation records as its source: the fingerprint of the English page's title, description and text. */
export const translationSource = (page: Pick<DocPage, "title" | "description" | "body">) => textHash(`${page.title}\n${page.description}\n${page.body}`);

/** A page as one language's docs show it: its translation, or the English page when there is none. */
export interface ShownDocPage extends DocPage {
  /** The language the page's text is in: the docs' language, or `en` when it isn't translated. */
  lang: string;
  /** A translation made from an English page that has changed since (shown with a notice). */
  outdated: boolean;
}

/**
 * The live English pages in another language: each page with a translation shows it, the rest stay English. Section
 * and order always come from the English page, so the sidebar is the same in every language.
 */
export function localizePages(pages: DocPage[], translations: Map<string, DocPage>, lang: string): ShownDocPage[] {
  return pages.map((p) => {
    const t = translations.get(p.slug);
    if (!t) return { ...p, lang: "en", outdated: false };
    return { ...t, slug: p.slug, section: p.section, order: p.order, sources: p.sources, lang, outdated: t.translated !== translationSource(p) };
  });
}

/** Pages in sidebar order: by section, then order, then title. */
export function sortPages<T extends Pick<DocMeta, "order" | "title"> & { section: string }>(pages: T[]): T[] {
  const rank = (s: string) => (DOC_SECTIONS as readonly string[]).indexOf(s);
  return [...pages].sort((a, b) => rank(a.section) - rank(b.section) || a.order - b.order || a.title.localeCompare(b.title));
}

/** After this many days without a review, a page is stale. */
export const REVIEW_DAYS = 90;

export type StaleReason = "review-old" | "never-reviewed" | "source-changed" | "repo-changed";

/**
 * Why a page may no longer match the app (docs/product/docs-site.md#stale-pages):
 * - it wasn't reviewed in `REVIEW_DAYS` days (or ever);
 * - an internal doc it was written from changed after its review (`sourceDates`: each source's last change, from the
 *   build's manifest; a source missing there is unknown, not stale);
 * - it is an edit of a repository page, and the repository page changed since the edit began.
 */
export function staleReasons(
  page: Pick<DocMeta, "reviewed" | "sources">,
  opts: { today: string; sourceDates: Record<string, string>; repoChanged?: boolean },
): StaleReason[] {
  const out: StaleReason[] = [];
  if (!page.reviewed) out.push("never-reviewed");
  else if (daysBetween(page.reviewed, opts.today) > REVIEW_DAYS) out.push("review-old");
  const reviewed = page.reviewed;
  if (reviewed && page.sources.some((s) => (opts.sourceDates[s.split("#")[0]] ?? "") > reviewed)) out.push("source-changed");
  if (opts.repoChanged) out.push("repo-changed");
  return out;
}

const daysBetween = (a: string, b: string) => Math.floor((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
