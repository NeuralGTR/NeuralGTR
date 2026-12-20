/**
 * The languages the UI is translated into (docs/product/i18n.md#locales), without the catalogs themselves, so
 * next.config.ts, the proxy and the language menus can name them without loading any messages.
 */

/** BCP 47 tags of the locales with catalogs; the first is the default, the source language and the fallback. */
export const LOCALES = ["en", "de", "fr", "es", "pt-BR", "ja", "zh-Hans"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Each language's name in itself, for the language menus: the same in every UI language, like a brand. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  de: "Deutsch",
  fr: "Français",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  ja: "日本語",
  "zh-Hans": "简体中文",
};
