/**
 * The website's public address (docs/product/web.md#sitemap-and-sitelinks): `NEURALGTR_SITE_URL`, or neuralgtr.com.
 * Read at build time for the sitemap, canonical links and structured data, so a self-hosted copy that sets it points
 * search engines at its own domain. No trailing slash.
 */
export function siteUrl(raw = process.env.NEURALGTR_SITE_URL): string {
  const v = raw?.trim().replace(/\/+$/, "");
  return v && /^https?:\/\/[^/\s]+$/.test(v) ? v : "https://neuralgtr.com";
}

export const SITE_URL = siteUrl();

/** A site path as an absolute URL: `/` → `https://neuralgtr.com/`, `/faq` → `https://neuralgtr.com/faq`. */
export const absoluteUrl = (path: string) => `${SITE_URL}${path}`;
