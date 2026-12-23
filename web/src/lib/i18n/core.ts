/**
 * Messages and formatting outside React (docs/product/i18n.md#outside-react): `lib/` code that builds UI text, the
 * desktop main process, the extension, VS Code and ngtr. Same catalogs, ICU syntax and named formats as
 * `useTranslations` / `useFormatter`, from use-intl's framework-free core.
 */

import { createFormatter, createTranslator } from "use-intl/core";

import { DEFAULT_LOCALE, loadLocale, messagesFor, type Locale, type Messages, type Namespace } from "@/messages";

import { formats, ignoreTimeZoneFallback } from "./formats";

let current: Locale = DEFAULT_LOCALE;

/**
 * The locale `translator()`, `messageLookup()` and `formatter()` use when none is passed: the language a browser page or
 * a process runs in. Set it once that language's catalogs are loaded (`loadLocale`): the app's provider in the browser,
 * the extension's pages, ngtr. Never set it on the server, where requests in different languages share the module.
 */
export const currentLocale = (): Locale => current;

export function setCurrentLocale(locale: Locale) {
  current = locale;
}

/**
 * Loads a language's catalogs, then makes it the current one: what a page or process that runs in one language
 * calls as it starts (ngtr, the browser extension's pages and service worker, the VS Code extension).
 */
export async function startLocale(locale: Locale): Promise<void> {
  await loadLocale(locale);
  setCurrentLocale(locale);
}

/** The language of the request being answered, with its `errors` catalog; undefined outside one. */
export interface RequestLanguage {
  locale: Locale;
  messages: Messages;
}

/** Next bundles the server's start apart from its routes, so what the one sets reaches the other only through the global object. */
const REQUEST = Symbol.for("neuralgtr.request-language");
type WithRequest = { [REQUEST]?: () => RequestLanguage | undefined };
const askedIn = () => (globalThis as WithRequest)[REQUEST]?.();

/** On the server: how `translator("errors")` learns the language of the request it answers (request-errors.ts). */
export function setRequestLanguage(read: () => RequestLanguage | undefined): void {
  (globalThis as WithRequest)[REQUEST] = read;
}

/**
 * `t(key, values)` for one namespace: `translator("sidebar")("chat.shared", { members: 3 })`. Without a `locale` it
 * reads the current one at each call, so a translator made when a module loads still follows the language loaded
 * and set later (`loadLocale`, `setCurrentLocale`).
 */
export function translator<N extends Namespace>(namespace: N, locale?: Locale) {
  // Only what the server's routes answer follows the request: the rest is also read by models and kept in the database.
  const asked = namespace === "errors" && !locale ? askedIn : () => undefined;
  const make = (l: Locale, messages: Messages) => createTranslator({ locale: l, messages, namespace, formats });
  type T = ReturnType<typeof make>;
  let made: { key: Messages; t: T } | null = null;
  const get = (): T => {
    const request = asked();
    const l = request?.locale ?? locale ?? current;
    // Keyed by the catalog object: it changes when the language changes or its catalogs finish loading.
    const key = request?.messages ?? messagesFor(l);
    if (made?.key !== key) made = { key, t: make(l, key) };
    return made.t;
  };
  // Each call goes to the translator for the language now; typed as one, so keys and arguments are still checked.
  type Fn = (...args: unknown[]) => unknown;
  const call = (method?: "rich" | "markup" | "raw" | "has"): Fn => (...args) => {
    const now = get() as unknown as Fn & Record<string, Fn>;
    return method ? now[method](...args) : now(...args);
  };
  const t = Object.assign(call(), { rich: call("rich"), markup: call("markup"), raw: call("raw"), has: call("has") });
  return t as unknown as T;
}

/**
 * A message by a key known only at run time, for keys written outside TypeScript where the catalog test reads them
 * (the browser extension's `data-i18n` attributes, extension/src/pages/text.ts). Those messages take no arguments.
 */
export function messageLookup(namespace: Namespace, locale?: Locale): (key: string) => string {
  return translator(namespace, locale) as unknown as (key: string) => string;
}

/** Dates, numbers, relative times and lists in a locale; `timeZone` defaults to the runtime's own. */
export function formatter(locale?: Locale, timeZone?: string) {
  return createFormatter({ locale: locale ?? current, formats, timeZone, onError: ignoreTimeZoneFallback });
}

/** An id as an ICU select key: selectors can't hold "-", so `create-skill` → `createSkill`. */
export const selectKey = (id: string) => id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
