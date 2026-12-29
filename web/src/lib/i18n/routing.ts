/**
 * Which address each page has in each language (docs/product/i18n.md#addresses). Every page is prerendered per locale
 * under `app/[locale]/`; the proxy maps public addresses onto those:
 * - The website and the docs site name the language in the address: `/features` is English, `/de/features` German.
 *   A visitor arriving from elsewhere at an English address goes to their own language (`arrivalLocale`); after that,
 *   the address decides.
 * - The app's pages (`/app`, `/login`, `/share/…`, the admin console, everything in the desktop app) keep one address
 *   and follow the saved choice (`LOCALE_COOKIE`), else the browser's languages. They are never cached.
 * Pure, so the proxy, the language menus and tests share it.
 */

import { negotiateLocale } from "@/lib/i18n/locale";
import { DEFAULT_LOCALE, LOCALES, type Locale } from "@/messages/locales";

/** Pages that keep one address in every language. */
const APP_PAGES = ["/app", "/login", "/admin", "/link", "/pair", "/share", "/join"];

export const isAppPage = (path: string) => APP_PAGES.some((p) => path === p || path.startsWith(`${p}/`));

/**
 * Whether a path is a page (rendered under `app/[locale]/`) rather than an API route, a file or another route handler.
 * Route handlers live outside `[locale]`, so they must be listed here.
 */
export function isPagePath(path: string): boolean {
  if (/^\/(api|updates|linux|_next|account)(\/|$)/.test(path) || path.startsWith("/__") || path.startsWith("/.")) return false;
  // /download is a page; /download/<package> is the package redirect (app/(site)/download/[package]/route.ts).
  if (path.startsWith("/download/")) return false;
  // A release's page is named by its tag, which has dots (/changelog/v0.6.1); the feeds beside it are files.
  if (/^\/changelog\/[^/]+$/.test(path)) return !path.endsWith(".xml");
  const last = path.slice(path.lastIndexOf("/") + 1);
  return !last.includes(".");
}

/** A leading locale segment split off: `/de/features` → `{ locale: "de", rest: "/features" }`; none → `locale: null`. */
export function splitLocale(path: string): { locale: Locale | null; rest: string } {
  const segment = path.split("/")[1] ?? "";
  const locale = (LOCALES as readonly string[]).includes(segment) ? (segment as Locale) : null;
  if (!locale) return { locale: null, rest: path };
  return { locale, rest: path.slice(segment.length + 1) || "/" };
}

/**
 * The language to send a visitor to when they arrive at a website or docs page's English address (`/features`) from
 * outside the site: their saved choice, else their browser's languages, as major sites do. Null to stay: English, or a
 * request from one of the site's own pages (a link to the English page, the language menu's pick) or with no browser
 * language at all (search engines index each address as it is).
 */
export function arrivalLocale({ cookie, acceptLanguage, fromSite }: { cookie?: string | null; acceptLanguage?: string | null; fromSite: boolean }): Locale | null {
  if (fromSite || (!cookie && !acceptLanguage)) return null;
  const locale = negotiateLocale({ cookie, acceptLanguage });
  return locale === DEFAULT_LOCALE ? null : locale;
}

/** A website or docs page's address in a locale: English has none, the others a prefix (`/features` → `/de/features`). */
export function localePath(locale: Locale, path: string): string {
  if (locale === DEFAULT_LOCALE) return path;
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

/**
 * A website or docs page's address in every language, for hreflang links and the sitemap: `{ en: "/x", de: "/de/x",
 * …, "x-default": "/x" }`. English is the default for anyone whose language has no translation.
 */
export function languageAlternates(path: string, absolute: (p: string) => string = (p) => p): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries(LOCALES.map((l) => [l, absolute(localePath(l, path))]));
  out["x-default"] = absolute(path);
  return out;
}
