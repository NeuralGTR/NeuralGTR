"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { CheckIcon, GlobeIcon } from "@/components/ui/icons";
import { saveLanguage } from "@/lib/i18n/language-choice";
import { localePath, splitLocale } from "@/lib/i18n/routing";
import { LOCALE_NAMES, LOCALES, type Locale } from "@/messages/locales";

/**
 * Opens the same page in another language, at its own address (`/de/features`; lib/i18n/routing.ts), and saves the pick
 * like Settings does, so the site and the app open in it next time (docs/product/i18n.md#choosing-the-language).
 */
function switchTo(next: Locale) {
  void saveLanguage(next);
  const { rest } = splitLocale(location.pathname);
  location.assign(localePath(next, rest) + location.search + location.hash);
}

/** The footer's language menu on the website and the docs site. */
export function LanguageSwitch({ tone = "border-[var(--site-line)] text-[var(--site-muted)] hover:text-[var(--site-text)]" }: { tone?: string }) {
  const t = useTranslations("common.languageMenu");
  const locale = useLocale() as Locale;
  return (
    <label className={`relative inline-flex w-fit items-center rounded-full border ${tone}`}>
      <GlobeIcon size={15} className="pointer-events-none absolute left-2.5" aria-hidden />
      <select
        value={locale}
        onChange={(e) => switchTo(e.target.value as Locale)}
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

/** The language's short mark on the header's button: EN, DE, PT, 日本, 中文. */
const SHORT: Record<Locale, string> = { en: "EN", de: "DE", fr: "FR", es: "ES", "pt-BR": "PT", ja: "日本", "zh-Hans": "中文" };

/** The website header's compact language menu: a globe and the language's mark, opening a short list. */
export function LanguageMenu() {
  const t = useTranslations("common.languageMenu");
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={t("site")}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-[var(--site-muted)] hover:bg-[var(--site-fill)] hover:text-[var(--site-text)] aria-expanded:bg-[var(--site-fill)] aria-expanded:text-[var(--site-text)]"
      >
        <GlobeIcon size={16} aria-hidden />
        <span>{SHORT[locale]}</span>
      </button>
      {open && (
        // The menu box sits inside a positioned wrapper, as in the Products menu: `.site-box` sets its own position.
        <div className="absolute right-0 top-full z-40 w-52 pt-2">
        <ul id={id} aria-label={t("site")} className="site-box site-strong bg-[var(--site-panel-2)]! p-1.5">
          {LOCALES.map((l) => (
            <li key={l}>
              <a
                href={localePath(l, splitLocale(typeof location === "undefined" ? "/" : location.pathname).rest)}
                lang={l}
                hrefLang={l}
                aria-current={l === locale ? "true" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  setOpen(false);
                  if (l !== locale) switchTo(l);
                }}
                className="flex min-h-10 items-center justify-between gap-3 rounded-xl px-3 text-sm hover:bg-[var(--site-fill)] focus-visible:bg-[var(--site-fill)] aria-[current]:font-semibold"
              >
                {LOCALE_NAMES[l]}
                {l === locale && <CheckIcon size={15} aria-hidden />}
              </a>
            </li>
          ))}
        </ul>
        </div>
      )}
    </div>
  );
}
