"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { rememberedItems, type Remembered, type RememberedItem } from "@/lib/desktop/remembered";

import { Row, secondaryBtn } from "./settings-controls";

/**
 * Settings → Chat → Allowed without asking (docs/product/code.md#remembered-approvals): the questions the user ticked
 * "Don't ask again" or "Always" for, each removable. The list lives in the desktop main process, which is what decides; this
 * page only shows it.
 */
export function RememberedSettings() {
  const t = useTranslations("settings.remembered");
  const [list, setList] = useState<Remembered | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void desktopCall<Remembered>("approvals:list").then(setList, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  const forget = ({ kind, value }: RememberedItem) =>
    void desktopCall<Remembered>("approvals:forget", { kind, value }).then(setList, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  const items = list ? rememberedItems(list) : [];
  return (
    <Row title={t("title")} hint={t("hint")} stack>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {list && !items.length && <p className="text-sm text-muted">{t("none")}</p>}
      {items.map((i) => (
        <div key={i.key} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm" title={i.label}>
            {i.label}
          </span>
          <button type="button" onClick={() => forget(i)} className={`${secondaryBtn} shrink-0`}>
            {t("remove")}
          </button>
        </div>
      ))}
    </Row>
  );
}
