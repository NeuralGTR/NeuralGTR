/**
 * The language setting (docs/product/i18n.md#choosing-the-language): Settings → General in the app and the desktop app.
 * The choice is the `LOCALE_COOKIE` cookie, which the proxy reads to pick the app's pages' language
 * (lib/i18n/routing.ts) and the desktop main process reads for its menus and dialogs; no cookie means "Automatic",
 * the browser's or the system's languages. It syncs with the account's other preferences (lib/sync/preferences.ts).
 * Browser only.
 */

import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locale";
import type { Locale } from "@/messages/locales";

/** What the setting holds: a language, or "auto" to follow the browser or system. */
export type LanguageChoice = Locale | "auto";

const listeners = new Set<() => void>();

export function loadLanguage(): LanguageChoice {
  const raw = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);
  const value = raw ? decodeURIComponent(raw) : null;
  return isLocale(value) ? value : "auto";
}

/** Saves the choice for the next page load; the caller reloads when the page should switch now. */
export function saveLanguage(choice: LanguageChoice): void {
  // 400 days, the longest a browser keeps a cookie; "auto" removes it.
  const life = choice === "auto" ? "max-age=0" : "max-age=34560000";
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${LOCALE_COOKIE}=${choice === "auto" ? "" : encodeURIComponent(choice)}; path=/; ${life}; samesite=lax${secure}`;
  listeners.forEach((fn) => fn());
}

/** Called when the saved choice changes (here, or from another device through account sync). */
export function onLanguage(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A synced copy's choice, or undefined when it has none (an older device's copy): then this device keeps its own. */
export function parseLanguage(v: unknown): LanguageChoice | undefined {
  return v === "auto" || isLocale(v) ? v : undefined;
}
