/**
 * The UI's message catalogs (docs/product/i18n.md): one JSON file per namespace and locale, ICU MessageFormat.
 * English is the source language and the only locale so far; its files are the type every other locale must match.
 *
 * Plain, framework-free TypeScript (JSON imports with attributes) so the desktop app, the browser extension,
 * VS Code and ngtr can import the same catalogs; React code reads them through next-intl (lib/i18n/).
 */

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

/** Locales the app has catalogs for; the first is the default and the fallback. */
export const LOCALES = ["en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export const NAMESPACES = Object.keys(en) as Namespace[];

const CATALOGS: Record<Locale, Messages> = { en };

/** All of a locale's messages (a locale without a catalog gets the default's). */
export function messagesFor(locale: string): Messages {
  return CATALOGS[(LOCALES as readonly string[]).includes(locale) ? (locale as Locale) : DEFAULT_LOCALE];
}
