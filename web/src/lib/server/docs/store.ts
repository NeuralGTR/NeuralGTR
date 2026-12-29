import "server-only";

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { checkSlug, parseDoc, sortPages, staleReasons, textHash, type DocPage, type DocSection, type StaleReason } from "@/lib/docs/pages";
import { AccountError, audit, type Client } from "@/lib/server/accounts/core";
import { all, get, run } from "@/lib/server/accounts/db";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * The docs site's pages (docs/product/docs-site.md#content): Markdown files in the repository (web/content/docs/), and
 * rows staff write in the admin console (`docs_pages`). A published row replaces the repository page with its slug or
 * adds a page of its own; a hidden row takes a repository page off the site.
 */

const DIR = () => path.join(process.cwd(), "content", "docs");

export interface RepoDoc {
  text: string;
  hash: string;
  page: DocPage;
}

let repoCache: Map<string, RepoDoc> | null = null;

/** The repository's pages by slug. A page that doesn't parse is a build error (content.test.ts checks every one). */
export function repoPages(): Map<string, RepoDoc> {
  if (repoCache && process.env.NODE_ENV === "production") return repoCache;
  const out = new Map<string, RepoDoc>();
  let files: string[] = [];
  try {
    files = readdirSync(DIR()).filter((f) => f.endsWith(".md"));
  } catch {
    // No content folder (a build without it): the database's pages only.
  }
  for (const f of files) {
    const slug = f.slice(0, -3);
    const text = readFileSync(path.join(DIR(), f), "utf8");
    const parsed = parseDoc(text);
    if (!parsed.ok || checkSlug(slug)) throw new Error(`web/content/docs/${f}: ${parsed.ok ? checkSlug(slug) : parsed.error}`);
    out.set(slug, { text, hash: textHash(text), page: { slug, ...parsed.meta, body: parsed.body } });
  }
  repoCache = out;
  return out;
}

const translationCache = new Map<string, Map<string, DocPage>>();

/**
 * A language's translated pages by slug, from web/content/docs/<locale>/ (docs/product/docs-site.md#translations). A
 * page without a translation is shown in English. Like the English pages, one that doesn't parse is a build error.
 */
export function translatedPages(locale: string): Map<string, DocPage> {
  const cached = translationCache.get(locale);
  if (cached && process.env.NODE_ENV === "production") return cached;
  const out = new Map<string, DocPage>();
  const dir = path.join(DIR(), locale);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".md"));
  } catch {
    // No translations in this language yet.
  }
  for (const f of files) {
    const slug = f.slice(0, -3);
    const parsed = parseDoc(readFileSync(path.join(dir, f), "utf8"));
    if (!parsed.ok || checkSlug(slug)) throw new Error(`web/content/docs/${locale}/${f}: ${parsed.ok ? checkSlug(slug) : parsed.error}`);
    out.set(slug, { slug, ...parsed.meta, body: parsed.body });
  }
  translationCache.set(locale, out);
  return out;
}

/**
 * Each internal doc's last change (YYYY-MM-DD), from `content/docs/sources.json`, which `npm run build` writes
 * (scripts/docs-sources.mjs). Empty when the build had no git history: then no page is stale for that reason.
 */
export function sourceDates(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(path.join(DIR(), "sources.json"), "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

export interface DocRow {
  slug: string;
  draft: string;
  published: string | null;
  hidden: number;
  base_hash: string | null;
  created_at: number;
  updated_at: number;
  published_at: number | null;
  updated_by: string | null;
}

/** The database is there unless accounts are off; it is never opened while the app is being built. */
const dbReady = () => process.env.NEXT_PHASE !== "phase-production-build" && process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase() !== "off";

async function rows(): Promise<DocRow[]> {
  if (!dbReady()) return [];
  return all<DocRow>("SELECT * FROM docs_pages");
}

/** What the site shows, from the repository's pages and the database's rows. */
export function livePagesOf(repo: Map<string, RepoDoc>, dbRows: DocRow[]): DocPage[] {
  const bySlug = new Map<string, DocPage>();
  for (const [slug, r] of repo) bySlug.set(slug, r.page);
  for (const r of dbRows) {
    if (r.hidden) {
      bySlug.delete(r.slug);
      continue;
    }
    if (r.published === null) continue;
    const parsed = parseDoc(r.published);
    if (parsed.ok) bySlug.set(r.slug, { slug: r.slug, ...parsed.meta, body: parsed.body });
  }
  return sortPages([...bySlug.values()]);
}

/**
 * The published pages. A database that can't be reached leaves the repository's pages up: the public docs never go
 * down with it.
 */
export async function livePages(): Promise<DocPage[]> {
  let dbRows: DocRow[] = [];
  try {
    dbRows = await rows();
  } catch (e) {
    console.error("Docs: the database's pages are left out:", e instanceof Error ? e.message : e);
  }
  return livePagesOf(repoPages(), dbRows);
}

// --- The admin console ---

export type DocOrigin = "repo" | "edited" | "new";
export type DocStatus = "live" | "draft" | "hidden";

export interface AdminDocItem {
  slug: string;
  title: string;
  section: DocSection | "";
  origin: DocOrigin;
  status: DocStatus;
  /** The draft differs from what the site shows. */
  unpublishedChanges: boolean;
  stale: StaleReason[];
  reviewed: string | null;
  updatedAt: number | null;
  publishedAt: number | null;
  updatedBy: string | null;
}

export interface AdminDoc extends AdminDocItem {
  /** Place in its section (from the shown text's front matter). */
  order: number;
  draft: string;
  published: string | null;
  /** The repository's text for this slug, or null. */
  repo: string | null;
}

function describe(slug: string, repo: RepoDoc | undefined, row: (DocRow & { editor?: string | null }) | undefined, today: string, dates: Record<string, string>): AdminDoc {
  const live = row?.hidden ? null : (row?.published ?? repo?.text ?? null);
  const draft = row?.draft ?? repo!.text;
  const shown = parseDoc(live ?? draft);
  const meta = shown.ok ? shown.meta : null;
  return {
    slug,
    title: meta?.title ?? slug,
    section: meta?.section ?? "",
    order: meta?.order ?? 100,
    origin: !repo ? "new" : row?.published ? "edited" : "repo",
    status: row?.hidden ? "hidden" : live === null ? "draft" : "live",
    unpublishedChanges: draft !== (live ?? repo?.text ?? ""),
    stale: meta ? staleReasons(meta, { today, sourceDates: dates, repoChanged: !!repo && !!row?.base_hash && row.base_hash !== repo.hash && row.published !== null }) : [],
    reviewed: meta?.reviewed ?? null,
    updatedAt: row?.updated_at ?? null,
    publishedAt: row?.published_at ?? null,
    updatedBy: row?.editor ?? null,
    draft,
    published: row?.published ?? null,
    repo: repo?.text ?? null,
  };
}

const today = () => new Date().toISOString().slice(0, 10);

const ROW_SELECT = "SELECT d.*, u.email AS editor FROM docs_pages d LEFT JOIN users u ON u.id = d.updated_by";

/** Every page, repository and database, in sidebar order, stale ones flagged. */
export async function adminDocs(): Promise<AdminDocItem[]> {
  const repo = repoPages();
  const dbRows = await all<DocRow & { editor: string | null }>(ROW_SELECT);
  const byRow = new Map(dbRows.map((r) => [r.slug, r]));
  const dates = sourceDates();
  const day = today();
  const slugs = new Set([...repo.keys(), ...byRow.keys()]);
  const docs = [...slugs].map((s) => describe(s, repo.get(s), byRow.get(s), day, dates));
  return sortPages(docs).map((d): AdminDocItem => {
    const { draft, published, repo, order, ...item } = d;
    void [draft, published, repo, order];
    return item;
  });
}

export async function adminDoc(slug: string): Promise<AdminDoc> {
  const repo = repoPages().get(slug);
  const row = await get<DocRow & { editor: string | null }>(`${ROW_SELECT} WHERE d.slug = ?`, slug);
  if (!repo && !row) throw new AccountError(errorText("docs.noSuchPage"), 404);
  return describe(slug, repo, row, today(), sourceDates());
}

function valid(text: unknown): string {
  if (typeof text !== "string") throw new AccountError("The page's text is missing.");
  const parsed = parseDoc(text);
  if (!parsed.ok) throw new AccountError(parsed.error);
  return text;
}

/** A new page of its own (not in the repository). It starts as a draft. */
export async function createDoc(slug: unknown, text: unknown, actor: string, client: Client): Promise<AdminDoc> {
  const bad = checkSlug(slug);
  if (bad) throw new AccountError(bad);
  const s = slug as string;
  const body = valid(text);
  if (repoPages().has(s) || (await get("SELECT slug FROM docs_pages WHERE slug = ?", s))) throw new AccountError(errorText("docs.slugTaken"), 409);
  const now = Date.now();
  await run("INSERT INTO docs_pages (slug, draft, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)", s, body, now, now, actor);
  await audit("admin.docs_create", { actor, ip: client.ip, detail: { slug: s } });
  return adminDoc(s);
}

/** Saves the draft; the site is unchanged until it is published. */
export async function saveDraft(slug: string, text: unknown, actor: string, client: Client): Promise<AdminDoc> {
  const body = valid(text);
  const repo = repoPages().get(slug);
  const now = Date.now();
  const changed = await run("UPDATE docs_pages SET draft = ?, updated_at = ?, updated_by = ? WHERE slug = ?", body, now, actor, slug);
  if (!changed) {
    if (!repo) throw new AccountError(errorText("docs.noSuchPage"), 404);
    await run(
      "INSERT INTO docs_pages (slug, draft, base_hash, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)",
      slug,
      body,
      repo.hash,
      now,
      now,
      actor,
    );
  }
  await audit("admin.docs_draft", { actor, ip: client.ip, detail: { slug } });
  return adminDoc(slug);
}

export type DocAction = "publish" | "unpublish" | "discard" | "rebase";
export const DOC_ACTIONS: readonly DocAction[] = ["publish", "unpublish", "discard", "rebase"];

/**
 * - `publish`: the draft goes live (a draft equal to the repository page just goes back to it).
 * - `unpublish`: the page leaves the site (a repository page is hidden until published again).
 * - `discard`: drops the database's row: a repository page is back to the repository's text, a page of its own is deleted.
 * - `rebase`: marks an edit as checked against the repository page's current text.
 */
export async function docAction(slug: string, action: unknown, actor: string, client: Client): Promise<AdminDoc | null> {
  if (!(DOC_ACTIONS as readonly unknown[]).includes(action)) throw new AccountError("Unknown action.");
  const repo = repoPages().get(slug);
  const row = await get<DocRow>("SELECT * FROM docs_pages WHERE slug = ?", slug);
  if (!repo && !row) throw new AccountError(errorText("docs.noSuchPage"), 404);
  const now = Date.now();
  switch (action as DocAction) {
    case "publish": {
      const text = valid(row?.draft ?? repo!.text);
      if (repo && text === repo.text) await run("DELETE FROM docs_pages WHERE slug = ?", slug);
      else await run("UPDATE docs_pages SET published = ?, hidden = 0, published_at = ?, updated_at = ?, updated_by = ? WHERE slug = ?", text, now, now, actor, slug);
      break;
    }
    case "unpublish":
      if (row) await run("UPDATE docs_pages SET published = NULL, hidden = ?, updated_at = ?, updated_by = ? WHERE slug = ?", repo ? 1 : 0, now, actor, slug);
      else
        await run(
          "INSERT INTO docs_pages (slug, draft, hidden, base_hash, created_at, updated_at, updated_by) VALUES (?, ?, 1, ?, ?, ?, ?)",
          slug,
          repo!.text,
          repo!.hash,
          now,
          now,
          actor,
        );
      break;
    case "discard":
      if (!row) throw new AccountError(errorText("docs.nothingToDiscard"), 409);
      await run("DELETE FROM docs_pages WHERE slug = ?", slug);
      break;
    case "rebase":
      if (!repo || !row) throw new AccountError(errorText("docs.onlyEdits"), 409);
      await run("UPDATE docs_pages SET base_hash = ?, updated_at = ?, updated_by = ? WHERE slug = ?", repo.hash, now, actor, slug);
      break;
  }
  await audit(`admin.docs_${action}`, { actor, ip: client.ip, detail: { slug } });
  return repo || action !== "discard" ? adminDoc(slug) : null;
}
