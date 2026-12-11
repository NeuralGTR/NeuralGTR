/**
 * The main process's words (native dialogs, menus) from the web app's message catalogs (docs/product/i18n.md#outside-react):
 * the `desktop` namespace in web/src/messages/<locale>/desktop.json, through the same translator and locale matching
 * as the web app and ngtr (web/src/lib/i18n), bundled into the main process (scripts/build-main.mjs).
 */

import { translator as catalogTranslator } from "@/lib/i18n/core";
import { negotiateLocale } from "@/lib/i18n/locale";
import { DEFAULT_LOCALE, type Locale, type Namespace } from "@/messages";

/** The locale with a catalog closest to the system's languages (`app.getPreferredSystemLanguages()`), else English. */
export const systemLocale = (preferred: readonly string[]): Locale => negotiateLocale({ acceptLanguage: preferred.join(",") });

/**
 * The terminal's language for ngtr, the POSIX way: LC_ALL, then LC_MESSAGES, then LANG (`de_DE.UTF-8` → `de-DE`),
 * matched to the closest catalog; `C`, `POSIX` and nothing set mean English.
 */
export function envLocale(): Locale {
  const raw = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "";
  const tag = raw.split(/[.@]/)[0].replace(/_/g, "-");
  return tag && tag !== "C" && tag !== "POSIX" ? systemLocale([tag]) : DEFAULT_LOCALE;
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * `t(key, values)` over one namespace (a dotted path, `"desktop.updates"`). A missing key returns the key's full path,
 * so a dialog never shows blank; web/src/lib/i18n/catalog.test.ts checks every key used here exists.
 * `locale` may be a function, called on first use (the system's languages are known once the app is ready).
 */
export function translator(namespace: string, locale: Locale | (() => Locale) = DEFAULT_LOCALE): Translate {
  let t: Translate | null = null;
  return (key, values) => {
    // Keys here are checked by the catalog test, not by the web app's typed keys.
    t ??= catalogTranslator(namespace as Namespace, typeof locale === "function" ? locale() : locale) as unknown as Translate;
    return t(key, values);
  };
}
