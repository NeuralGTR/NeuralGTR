"use client";

import type { ReactNode } from "react";

import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";

import { formats, ignoreTimeZoneFallback } from "@/lib/i18n/formats";
import type { Locale } from "@/messages";

/**
 * Messages and formats for Client Components (docs/product/i18n.md#what-each-page-loads). The root layout passes the
 * request's locale and only the messages the website's client parts read (lib/i18n/website-messages.ts); the app's
 * pages add every catalog from their script (app-i18n-provider.tsx). No `timeZone`, so dates show in the browser's
 * own zone. Kept free of catalog imports, so the website's script doesn't carry them.
 */
export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: AbstractIntlMessages; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} formats={formats} onError={ignoreTimeZoneFallback}>
      {children}
    </NextIntlClientProvider>
  );
}
