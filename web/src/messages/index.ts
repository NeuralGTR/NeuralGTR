/**
 * The UI's message catalogs (docs/product/i18n.md): one JSON file per namespace and locale, ICU MessageFormat.
 * English is the source language: its files are the type every other locale must match, and it is always loaded. The
 * other locales (locales.ts) load on first use with `loadLocale`, so a page or process carries only its own language.
 *
 * Plain, framework-free TypeScript (JSON imports with attributes) so the desktop app, the browser extension,
 * VS Code and ngtr can import the same catalogs; React code reads them through next-intl (lib/i18n/).
 */

import type { Locale } from "./locales";

import account from "./en/account.json" with { type: "json" };
import admin from "./en/admin.json" with { type: "json" };
import anywhere from "./en/anywhere.json" with { type: "json" };
import changelog from "./en/changelog.json" with { type: "json" };
import chat from "./en/chat.json" with { type: "json" };
import code from "./en/code.json" with { type: "json" };
import common from "./en/common.json" with { type: "json" };
import composer from "./en/composer.json" with { type: "json" };
import desktop from "./en/desktop.json" with { type: "json" };
import docs from "./en/docs.json" with { type: "json" };
import errors from "./en/errors.json" with { type: "json" };
import extension from "./en/extension.json" with { type: "json" };
import localModels from "./en/localModels.json" with { type: "json" };
import mail from "./en/mail.json" with { type: "json" };
import ngtr from "./en/ngtr.json" with { type: "json" };
import pages from "./en/pages.json" with { type: "json" };
import pairing from "./en/pairing.json" with { type: "json" };
import settings from "./en/settings.json" with { type: "json" };
import share from "./en/share.json" with { type: "json" };
import shortcuts from "./en/shortcuts.json" with { type: "json" };
import sidebar from "./en/sidebar.json" with { type: "json" };
import site from "./en/site.json" with { type: "json" };
import ui from "./en/ui.json" with { type: "json" };
import updates from "./en/updates.json" with { type: "json" };
import vscode from "./en/vscode.json" with { type: "json" };

/** Every namespace, keyed by its file name; a new file is added here. `desktop` is the desktop main process's (desktop/src/i18n.ts); `errors` holds what the server's routes answer; `ngtr` is the terminal app's (desktop/cli); `extension` the browser extension's; `vscode` the VS Code extension's. */
const en = { account, admin, anywhere, changelog, chat, code, common, composer, desktop, docs, errors, extension, localModels, mail, ngtr, pages, pairing, settings, share, shortcuts, sidebar, site, ui, updates, vscode };

export type Messages = typeof en;
export type Namespace = keyof Messages;

/**
 * What a translated locale's catalogs must match: English's shape with any text. English's own type has each message
 * as its literal text (the generated `.d.json.ts` files, which type the ICU arguments), which no translation is.
 */
type AnyText<T> = T extends string ? string : { [K in keyof T]: AnyText<T[K]> };
export type Catalog = AnyText<Messages>;

export { DEFAULT_LOCALE, LOCALE_NAMES, LOCALES, type Locale } from "./locales";

export const NAMESPACES = Object.keys(en) as Namespace[];

/** Each translated locale's catalogs, one chunk per language (`<locale>/index.ts`). */
const LOADERS: Record<Exclude<Locale, "en">, () => Promise<{ default: Catalog }>> = {
  de: () => import("./de/index"),
  fr: () => import("./fr/index"),
  es: () => import("./es/index"),
  "pt-BR": () => import("./pt-BR/index"),
  ja: () => import("./ja/index"),
  "zh-Hans": () => import("./zh-Hans/index"),
};

const CATALOGS: Partial<Record<Locale, Messages>> = { en };
const LOADING = new Map<Locale, Promise<Messages>>([["en", Promise.resolve(en)]]);

/**
 * Loads a locale's catalogs once and returns the same promise every time (React's `use` needs that); after it
 * resolves, `messagesFor` and `translator()` return that language. Call it where a locale is chosen: the request
 * config, the app's provider, the desktop main process, ngtr, the extensions.
 */
export function loadLocale(locale: Locale): Promise<Messages> {
  let pending = LOADING.get(locale);
  if (!pending) {
    // Same keys and arguments as English (catalog.test.ts); only the text differs from English's literal types.
    pending = LOADERS[locale as Exclude<Locale, "en">]().then((m) => (CATALOGS[locale] = m.default as unknown as Messages));
    LOADING.set(locale, pending);
  }
  return pending;
}

/** A locale's messages once `loadLocale` has loaded them, else undefined. */
export const loadedMessages = (locale: Locale): Messages | undefined => CATALOGS[locale];

/** A locale's messages if they are loaded (`loadLocale`), else English's: a missing language never shows blank. */
export function messagesFor(locale: string): Messages {
  return CATALOGS[locale as Locale] ?? en;
}
