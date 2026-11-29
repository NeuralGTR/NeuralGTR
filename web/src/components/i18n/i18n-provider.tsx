"use client";

import type { ReactNode } from "react";

import { NextIntlClientProvider } from "next-intl";

import { ignoreTimeZoneFallback } from "@/lib/i18n/core";
import { formats } from "@/lib/i18n/formats";
import type { Locale, Messages } from "@/messages";

/**
 * Messages and formats for Client Components (docs/product/i18n.md). The root layout passes the request's locale and
 * catalog; no `timeZone`, so dates show in the browser's own zone.
 */
export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} formats={formats} onError={ignoreTimeZoneFallback}>
      {children}
    </NextIntlClientProvider>
  );
}
