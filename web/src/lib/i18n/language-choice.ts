/**
 * The language setting (docs/product/i18n.md#choosing-the-language): Settings → General in the app and the desktop app.
 * The choice is the `LOCALE_COOKIE` cookie, which the proxy reads to pick the app's pages' language
 * (lib/i18n/routing.ts); no cookie means "Automatic", the browser's or the system's languages. In the desktop app the
 * window's custom scheme keeps no cookies, so the main process keeps the choice and adds the cookie to the requests it
 * passes on (desktop/src/app-locale.ts); the page reads it from the bridge and saves it there. It syncs with the account's other preferences (lib/sync/preferences.ts).
 * Browser only.
 */

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locale";
import type { Locale } from "@/messages/locales";

/** What the setting holds: a language, or "auto" to follow the browser or system. */
export type LanguageChoice = Locale | "auto";

const listeners = new Set<() => void>();

/** The desktop app's choice once this page has saved one (the bridge holds it as the page loaded). */
let desktopChoice: LanguageChoice | null = null;

/** The desktop app's setting, or null outside it (and in builds before the bridge carried it). */
function desktopLanguage(): LanguageChoice | null {
  const bridge = desktopBridge();
  if (!bridge || !("language" in bridge)) return null;
  if (desktopChoice) return desktopChoice;
  return isLocale(bridge.language) ? bridge.language : "auto";
}

export function loadLanguage(): LanguageChoice {
  const desktop = desktopLanguage();
  if (desktop) return desktop;
  const raw = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);
  const value = raw ? decodeURIComponent(raw) : null;
  return isLocale(value) ? value : "auto";
}

/** Saves the choice for the next page load; the caller reloads, once it resolves, when the page should switch now. */
export async function saveLanguage(choice: LanguageChoice): Promise<void> {
  if (desktopLanguage()) {
    await desktopCall("language:set", { language: choice });
    desktopChoice = choice;
    listeners.forEach((fn) => fn());
    return;
  }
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
