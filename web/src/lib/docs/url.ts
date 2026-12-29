/**
 * The public docs site's address (docs/product/docs-site.md#serving). Shared by the proxy (which host is the docs
 * host), the docs pages (canonical links, structured data, the sitemap) and the admin console (links to pages).
 */

/** `NEURALGTR_DOCS_URL`, or https://docs.neuralgtr.com. No trailing slash. */
export function docsUrl(raw = process.env.NEURALGTR_DOCS_URL): string {
  const v = raw?.trim().replace(/\/+$/, "");
  return v && /^https?:\/\/[^/\s]+$/.test(v) ? v : "https://docs.neuralgtr.com";
}

/** A docs path as an absolute URL: `/` is the docs home, `/local-models` a page. */
export const docsPageUrl = (slug: string | null, base = docsUrl()) => (slug ? `${base}/${slug}` : `${base}/`);

/**
 * Whether a request's Host header names the docs host: the host of `NEURALGTR_DOCS_URL`, or `docs.localhost` on any
 * port (local development; browsers resolve *.localhost to this computer).
 */
export function isDocsHost(host: string | null | undefined, base = docsUrl()): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === new URL(base).host || /^docs\.localhost(:\d{1,5})?$/.test(h);
}

/** A page's slug: lowercase words joined by `-`, at most 80 characters (it is the page's whole path). */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isSlug = (v: unknown): v is string => typeof v === "string" && v.length <= 80 && SLUG_RE.test(v);

/** Slugs a page can't take: the docs host's own files and folders, and the product's paths (so a link never means two things). */
export const RESERVED_SLUGS = new Set(["docs", "api", "admin", "app", "login", "account", "search", "sitemap", "robots", "llms"]);

/** A path on the docs host that may be a page (`/local-models`). */
export const isDocsSlugPath = (p: string) => p.startsWith("/") && isSlug(p.slice(1)) && !RESERVED_SLUGS.has(p.slice(1));

/** The docs host's own files, served from `/docs/<file>` (app/docs/). */
export const DOCS_FILES = new Set(["/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt", "/search.json"]);
