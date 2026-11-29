import "server-only";

import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { DEFAULT_LOCALE, LOCALES, messagesFor } from "@/messages";

import { formats } from "./formats";
import { LOCALE_COOKIE, negotiateLocale } from "./locale";

/**
 * next-intl's per-request setup (next.config.ts points here). With one locale the request isn't read at all, so
 * every page can still be prerendered (`cacheComponents`); a second locale turns on the negotiation
 * (docs/product/i18n.md#adding-a-language).
 */
export default getRequestConfig(async () => {
  const locale =
    LOCALES.length === 1
      ? DEFAULT_LOCALE
      : negotiateLocale({ cookie: (await cookies()).get(LOCALE_COOKIE)?.value, acceptLanguage: (await headers()).get("accept-language") });
  return { locale, messages: messagesFor(locale), formats };
});
