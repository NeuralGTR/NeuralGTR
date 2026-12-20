/**
 * The website's pages (app/[locale]/(site)/, docs/product/web.md#website), apart from the app. Shared by the host rules
 * (surface.ts: the desktop app has no website) and the browser extension (extension/src/policy.ts: NeuralGTR may read
 * its own website, never its app pages).
 */

const SITE_PAGES = ["/how-it-works", "/local-models", "/download", "/products", "/features", "/compare", "/privacy", "/teams", "/faq", "/contact", "/contributors", "/changelog", "/terms", "/privacy-policy"];

export const isSitePage = (p: string) => p === "/" || SITE_PAGES.some((s) => p === s || p.startsWith(`${s}/`));
