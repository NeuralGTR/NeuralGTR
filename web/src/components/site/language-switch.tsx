"use client";

import { useLocale, useTranslations } from "next-intl";

import { GlobeIcon } from "@/components/ui/icons";
import { localePath, splitLocale } from "@/lib/i18n/routing";
import { LOCALE_NAMES, LOCALES, type Locale } from "@/messages/locales";

/**
 * The website's and docs site's language menu (footer): opens the same page in another language, at its own address
 * (`/de/features`; lib/i18n/routing.ts). Search engines find the other languages through each page's hreflang links.
 */
export function LanguageSwitch({ tone = "border-[var(--site-line)] text-[var(--site-muted)] hover:text-[var(--site-text)]" }: { tone?: string }) {
  const t = useTranslations("common.languageMenu");
  const locale = useLocale() as Locale;
  const go = (next: Locale) => {
    const { rest } = splitLocale(location.pathname);
    location.assign(localePath(next, rest) + location.search + location.hash);
  };
  return (
    <label className={`relative inline-flex w-fit items-center rounded-full border ${tone}`}>
      <GlobeIcon size={15} className="pointer-events-none absolute left-2.5" aria-hidden />
      <select
        value={locale}
        onChange={(e) => go(e.target.value as Locale)}
        aria-label={t("site")}
        className="min-h-9 appearance-none rounded-full bg-transparent py-1.5 pr-3.5 pl-8 text-xs outline-none"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {LOCALE_NAMES[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
