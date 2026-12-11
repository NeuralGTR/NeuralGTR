import { siteUrl } from "@/lib/site-url";
import { surface } from "@/lib/surface";

/**
 * Where docs links point on this server: `/docs/<slug>` on one host (local development, `NEURALGTR_SURFACE=all`), and
 * `/<slug>` everywhere the docs are served from their own host (docs/product/docs-site.md#serving). It depends only on
 * the server's settings, so cached pages stay right.
 */
export const docsBase = () => (surface() === "all" ? "/docs" : "");

export const docsHref = (slug: string | null, base = docsBase()) => (slug ? `${base}/${slug}` : base || "/");

/** The website's home from the docs: `/` on one host, else `NEURALGTR_SITE_URL` or https://neuralgtr.com. */
export function siteHome(): string {
  return surface() === "all" ? "/" : `${siteUrl()}/`;
}
