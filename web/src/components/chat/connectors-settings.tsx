"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConnectorTile } from "@/components/ui/brand-tile";
import { CONNECTOR_CATEGORIES, CONNECTORS, findConnectors, type ConnectorCategory } from "@/lib/connectors/directory";
import { DOWNLOAD_URL } from "@/lib/site";

import { Group, input, secondaryBtn } from "./settings-controls";

/**
 * Settings → Connectors in a browser (docs/product/connectors.md): the apps the model can use in the desktop app and
 * `ngtr`, which keep and run them (signing in, encrypted tokens, asking before changes), and how to get each.
 */
export function ConnectorsSettings() {
  const t = useTranslations("settings.connectors");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ConnectorCategory | "all">("all");
  const categoryLabel = (c: ConnectorCategory | "all") =>
    ({ all: t("categories.all"), work: t("categories.work"), code: t("categories.code"), docs: t("categories.docs"), business: t("categories.business"), files: t("categories.files"), search: t("categories.search") })[c];

  const filters = (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} className={`${input} sm:flex-1`} />
      <select
        value={category}
        onChange={(e) => setCategory(e.target.value as ConnectorCategory | "all")}
        aria-label={t("category")}
        className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
      >
        {(["all", ...CONNECTOR_CATEGORIES] as const).map((c) => (
          <option key={c} value={c}>
            {categoryLabel(c)}
          </option>
        ))}
      </select>
    </div>
  );
  const shown = findConnectors(query, category);

  return (
    <Group title={t("directory")} hint={t("browserHint", { count: CONNECTORS.length })}>
      <div className="flex flex-col gap-3 py-4">
        {DOWNLOAD_URL && (
          <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer" className={`${secondaryBtn} self-start`}>
            {t("getDesktop")}
          </a>
        )}
        {filters}
        <ul className="flex flex-col divide-y divide-border">
          {shown.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="flex items-center gap-3 text-sm">
                <ConnectorTile id={c.id} size={28} />
                {c.name}
              </span>
              <code className="text-xs text-muted">{t("ngtrCommand", { id: c.id })}</code>
            </li>
          ))}
        </ul>
      </div>
    </Group>
  );
}
