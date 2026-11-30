"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { SEARCH_BACKEND_KINDS, SEARCH_BACKENDS, normalizeSearchBackend, type SearchBackendKind } from "@/lib/search/backends";
import { deviceSearchBackend, onDeviceSearchBackend, setDeviceSearchBackend } from "@/lib/search/device-search";

import { input, Row, secondaryBtn } from "./settings-controls";

/** The choices: ours (`default`), your own SearXNG at an address, or a search API with your key. */
type Choice = "default" | "searxng" | SearchBackendKind;

/**
 * Settings → Tools → **Search with** (docs/product/search.md#search-backends): our SearXNG, your own SearXNG, or a
 * search API with your own key. The choice is kept in this browser and sent with each request (never stored on the
 * server). The desktop app has no SearXNG of its own, so there the default is one on this computer's port 8888.
 */
export function SearchBackendSettings() {
  const t = useTranslations("settings.searchBackend");
  const desktop = useDesktopBridge();
  const [saved, setSaved] = useState(() => deviceSearchBackend());
  const [choice, setChoice] = useState<Choice>(saved?.kind ?? "default");
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(saved?.kind === "searxng" ? saved.url : "");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => onDeviceSearchBackend(() => setSaved(deviceSearchBackend())), []);

  const preset = choice === "default" || choice === "searxng" ? null : SEARCH_BACKENDS[choice];
  const save = () => {
    if (choice === "default") {
      setDeviceSearchBackend(null);
      setError(null);
      return;
    }
    if (choice === "searxng") {
      const b = normalizeSearchBackend({ kind: "searxng", url: address });
      if (!b || b.kind !== "searxng") return setError(t("enterSearxngAddress"));
      setDeviceSearchBackend(b);
      setAddress(b.url);
      setError(null);
      return;
    }
    const b = normalizeSearchBackend({ kind: choice, key });
    if (!b) return setError(t("pasteYourKey", { label: SEARCH_BACKENDS[choice].label }));
    setDeviceSearchBackend(b);
    setKey("");
    setError(null);
  };
  const changed =
    choice === "default" ? !!saved : choice === "searxng" ? saved?.kind !== "searxng" || saved.url !== address.trim() : saved?.kind !== choice || !!key.trim();

  const hint = !saved ? (
    desktop ? t("desktopDefault") : t("neuralgtrSOwnSearch")
  ) : saved.kind === "searxng" ? (
    t("searchingWithOwnSearxng", { host: hostOf(saved.url) })
  ) : (
    <>
      {t("searchingWith")} {SEARCH_BACKENDS[saved.kind].label} {t("onYourOwnKey")} {SEARCH_BACKENDS[saved.kind].label} {t("charges", { price: SEARCH_BACKENDS[saved.kind].price })}
    </>
  );

  return (
    <Row title={t("searchWith")} hint={hint} stack>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value as Choice);
            setError(null);
          }}
          aria-label={t("searchBackend")}
          className={`${input} sm:w-48`}
        >
          <option value="default">{desktop ? t("searxngOnThisComputer") : t("neuralgtrSearch")}</option>
          <option value="searxng">{t("yourOwnSearxng")}</option>
          {SEARCH_BACKEND_KINDS.map((k) => (
            <option key={k} value={k}>
              {SEARCH_BACKENDS[k].label}
            </option>
          ))}
        </select>
        {choice === "searxng" && (
          <input
            type="url"
            inputMode="url"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && changed && save()}
            placeholder={t("searxngAddressPlaceholder")}
            aria-label={t("searxngAddress")}
            autoComplete="off"
            spellCheck={false}
            className={`${input} min-w-0 flex-1`}
          />
        )}
        {preset && (
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={saved?.kind === choice ? t("keySavedPasteTo") : t("apiKey", { label: preset.label })}
            aria-label={t("apiKey", { label: preset.label })}
            autoComplete="off"
            className={`${input} min-w-0 flex-1`}
          />
        )}
        <button type="button" onClick={save} disabled={!changed} className={`${secondaryBtn} disabled:opacity-40`}>
          {t("save")}
        </button>
      </div>
      {choice === "searxng" && <p className="text-xs text-muted">{desktop ? t("searxngNoteDesktop") : t("searxngNote")}</p>}
      {preset && (
        <p className="text-xs text-muted">
          {preset.price}.{" "}
          <a href={preset.keysUrl} target="_blank" rel="noreferrer" className="underline">
            {t("getA")} {preset.label} {t("key")}
          </a>
        </p>
      )}
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </Row>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
