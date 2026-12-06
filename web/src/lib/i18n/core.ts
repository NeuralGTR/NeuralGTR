/**
 * Messages and formatting outside React (docs/product/i18n.md#outside-react): `lib/` code that builds UI text, the
 * desktop main process, the extension, VS Code and ngtr. Same catalogs, ICU syntax and named formats as
 * `useTranslations` / `useFormatter`, from use-intl's framework-free core.
 */

import { createFormatter, createTranslator } from "use-intl/core";

import { DEFAULT_LOCALE, messagesFor, type Locale, type Namespace } from "@/messages";

import { formats, ignoreTimeZoneFallback } from "./formats";

/** `t(key, values)` for one namespace: `translator("sidebar")("chat.shared", { members: 3 })`. */
export function translator<N extends Namespace>(namespace: N, locale: Locale = DEFAULT_LOCALE) {
  return createTranslator({ locale, messages: messagesFor(locale), namespace, formats });
}

/** Dates, numbers, relative times and lists in a locale; `timeZone` defaults to the runtime's own. */
export function formatter(locale: Locale = DEFAULT_LOCALE, timeZone?: string) {
  return createFormatter({ locale, formats, timeZone, onError: ignoreTimeZoneFallback });
}

/** An id as an ICU select key: selectors can't hold "-", so `create-skill` → `createSkill`. */
export const selectKey = (id: string) => id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
