/**
 * Which locale a request gets (docs/product/i18n.md#locales): the saved choice in the `LOCALE_COOKIE` cookie when it
 * names a locale we have, else the best match for the browser's Accept-Language, else the default.
 * Pure, so the server, the desktop app and tests share it.
 */

import { DEFAULT_LOCALE, LOCALES, type Locale } from "@/messages/locales";

/** The cookie the language setting writes (`en`, `pt-BR`, ...): the app's pages follow it (lib/i18n/routing.ts). */
export const LOCALE_COOKIE = "neuralgtr-locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Accept-Language's tags, most wanted first; `*` and tags with q=0 are left out. */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  const tags: { tag: string; q: number; i: number }[] = [];
  header.split(",").forEach((part, i) => {
    const [tag, ...params] = part.trim().split(";");
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    if (!tag || tag === "*" || !Number.isFinite(q) || q <= 0) return;
    tags.push({ tag: tag.trim(), q, i });
  });
  // A stable sort: equal weights keep the header's order.
  return tags.sort((a, b) => b.q - a.q || a.i - b.i).map((t) => t.tag);
}

/** The supported locale closest to one language tag: exact (any case), then the same language (`en-GB` → `en`). */
export function matchLocale(tag: string): Locale | undefined {
  const lower = tag.toLowerCase();
  const exact = LOCALES.find((l) => l.toLowerCase() === lower);
  if (exact) return exact;
  const language = lower.split("-")[0];
  return LOCALES.find((l) => l.toLowerCase() === language) ?? LOCALES.find((l) => l.toLowerCase().split("-")[0] === language);
}

export function negotiateLocale({ cookie, acceptLanguage }: { cookie?: string | null; acceptLanguage?: string | null }): Locale {
  if (cookie) {
    const saved = matchLocale(cookie);
    if (saved) return saved;
  }
  for (const tag of parseAcceptLanguage(acceptLanguage)) {
    const found = matchLocale(tag);
    if (found) return found;
  }
  return DEFAULT_LOCALE;
}

/** The browser's languages matched to a catalog, for pages without a cookie or server: the browser extension's. */
export function browserLocale(): Locale {
  return negotiateLocale({ acceptLanguage: typeof navigator === "undefined" ? null : navigator.languages.join(",") });
}
