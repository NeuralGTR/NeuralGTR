"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { loadLanguage, saveLanguage, type LanguageChoice } from "@/lib/i18n/language-choice";
import { LOCALE_NAMES, LOCALES } from "@/messages/locales";

import { Row } from "./settings-controls";

/**
 * Settings → General → Language (docs/product/i18n.md#choosing-the-language). The page reloads in the new language,
 * since every page is prerendered per locale; in the desktop app the menus and dialogs follow it too.
 */
export function LanguageRow() {
  const t = useTranslations("common.languageMenu");
  const [choice, setChoice] = useState<LanguageChoice>(loadLanguage);
  const pick = (next: LanguageChoice) => {
    setChoice(next);
    void saveLanguage(next).finally(() => location.reload());
  };
  return (
    <Row title={t("label")} hint={t("hint")}>
      <select
        value={choice}
        onChange={(e) => pick(e.target.value as LanguageChoice)}
        aria-label={t("label")}
        className="max-w-56 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
      >
        <option value="auto">{t("automatic")}</option>
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {LOCALE_NAMES[l]}
          </option>
        ))}
      </select>
    </Row>
  );
}
