import "server-only";

import { locale as rootLocale } from "next/root-params";
import { getRequestConfig } from "next-intl/server";

import { DEFAULT_LOCALE, loadLocale } from "@/messages";

import { formats } from "./formats";
import { isLocale } from "./locale";

/**
 * next-intl's per-request setup (next.config.ts points here). Every page sits under `app/[locale]/`, prerendered per
 * locale, and the proxy picks which one a request gets (lib/i18n/routing.ts), so the locale is the root parameter.
 * Code outside `[locale]` (route handlers, app/manifest.ts) has no root parameter and gets English.
 */
export default getRequestConfig(async () => {
  let param: string | undefined;
  try {
    param = await rootLocale();
  } catch {
    // Not inside a page (a route handler or a metadata route).
  }
  const locale = isLocale(param) ? param : DEFAULT_LOCALE;
  return { locale, messages: await loadLocale(locale), formats };
});
