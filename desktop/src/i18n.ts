/**
 * The main process's words (native dialogs, menus) from the web app's message catalogs (docs/product/i18n.md#outside-react):
 * the `desktop` namespace in web/src/messages/<locale>/desktop.json, ICU MessageFormat like everywhere else.
 * The main process can't import the web app's code, so it reads the JSON: copied into dist/messages by
 * scripts/build-messages.mjs for a packaged app, straight from web/src/messages when run from the repository.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { IntlMessageFormat } from "intl-messageformat";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOCALE = "en";

type Tree = { [key: string]: string | Tree };

function messagesDir(): string {
  const copied = path.join(here, "messages");
  return existsSync(copied) ? copied : path.resolve(here, "..", "..", "web", "src", "messages");
}

/** Locales that have catalogs (folders of web/src/messages). */
export function availableLocales(): string[] {
  return readdirSync(messagesDir(), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

/** The locale with a catalog closest to the system's languages (exact tag, then its language), else English. */
export function pickLocale(preferred: readonly string[], available: readonly string[]): string {
  const lower = available.map((l) => l.toLowerCase());
  for (const tag of preferred) {
    const t = tag.toLowerCase();
    const i = lower.indexOf(t) >= 0 ? lower.indexOf(t) : lower.indexOf(t.split("-")[0]);
    if (i >= 0) return available[i];
  }
  return DEFAULT_LOCALE;
}

function load(locale: string, namespace: string): Tree {
  const file = path.join(messagesDir(), locale, `${namespace}.json`);
  return JSON.parse(readFileSync(existsSync(file) ? file : path.join(messagesDir(), DEFAULT_LOCALE, `${namespace}.json`), "utf8")) as Tree;
}

/**
 * `t(key, values)` over one namespace (a dotted prefix, `"desktop.updates"`). A missing key returns the key itself,
 * so a dialog never shows blank; web/src/lib/i18n/catalog.test.ts checks every key used here exists.
 * `locale` may be a function, called on first use (the system's languages are known once the app is ready).
 */
export function translator(namespace: string, locale: string | (() => string) = DEFAULT_LOCALE) {
  const [file, ...prefix] = namespace.split(".");
  let loaded: { locale: string; tree: string | Tree | undefined } | null = null;
  const cache = new Map<string, IntlMessageFormat>();
  return (key: string, values?: Record<string, string | number>): string => {
    if (!loaded) {
      const l = typeof locale === "function" ? locale() : locale;
      let tree: string | Tree | undefined = load(l, file);
      for (const part of prefix) tree = typeof tree === "object" ? tree[part] : undefined;
      loaded = { locale: l, tree };
    }
    let message: string | Tree | undefined = loaded.tree;
    for (const part of key.split(".")) message = typeof message === "object" ? message[part] : undefined;
    if (typeof message !== "string") return `${namespace}.${key}`;
    let format = cache.get(key);
    if (!format) cache.set(key, (format = new IntlMessageFormat(message, loaded.locale)));
    return String(format.format(values));
  };
}
