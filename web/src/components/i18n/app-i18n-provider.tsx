"use client";

import type { ReactNode } from "react";

import { useLocale } from "next-intl";

import { messagesFor } from "@/messages";

import { I18nProvider } from "./i18n-provider";

/**
 * Every catalog, for the app's pages (/app, /account, /admin, /login, /link, /pair, /share; their layouts). The
 * catalogs come with the page's script, which browsers cache between visits, instead of inside every page's HTML
 * (docs/product/i18n.md#what-each-page-loads). The app's `lib/` code reads them through `translator()` anyway.
 */
export function AppI18nProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  return (
    <I18nProvider locale={locale} messages={messagesFor(locale)}>
      {children}
    </I18nProvider>
  );
}
