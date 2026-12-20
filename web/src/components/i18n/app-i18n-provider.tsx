"use client";

import { use, type ReactNode } from "react";

import { useLocale } from "next-intl";

import { setCurrentLocale } from "@/lib/i18n/core";
import { loadedMessages, loadLocale, type Locale } from "@/messages";

import { I18nProvider } from "./i18n-provider";

/**
 * Every catalog of the page's language, for the app's pages (/app, /account, /admin, /login, /link, /pair, /share;
 * their layouts). English comes with the page's script; another language loads as one chunk of its own, which
 * browsers cache between visits, instead of inside every page's HTML (docs/product/i18n.md#what-each-page-loads). The
 * app's `lib/` code reads the same language through `translator()`, so it is set as the page's current locale.
 */
export function AppI18nProvider({ children }: { children: ReactNode }) {
  const locale = useLocale() as Locale;
  const messages = loadedMessages(locale) ?? use(loadLocale(locale));
  if (typeof window !== "undefined") setCurrentLocale(locale);
  return (
    <I18nProvider locale={locale} messages={messages}>
      {children}
    </I18nProvider>
  );
}
