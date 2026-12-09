"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { loadAccountSearch, onAccountSearch, removeAccountSearch, saveAccountSearch, type AccountSearchView } from "@/lib/search/account-search";
import { SEARCH_BACKEND_KINDS, SEARCH_BACKENDS, normalizeSearchBackend, type SearchBackend, type SearchBackendKind } from "@/lib/search/backends";
import { deviceSearchBackend, onDeviceSearchBackend, setDeviceSearchBackend } from "@/lib/search/device-search";

import { input, Row, secondaryBtn, Switch } from "./settings-controls";

/** The choices: ours (`default`), your own SearXNG at an address, or a search API with your key. */
type Choice = "default" | "searxng" | SearchBackendKind;

/** Saving to the account: the one request in flight, or what went wrong. */
type Saving = { status: "idle" } | { status: "saving" } | { status: "failed"; error: string };

/**
 * Settings → Tools → **Search with** (docs/product/search.md#search-backends): our SearXNG, your own SearXNG, or a
 * search API with your own key. Signed in, it is kept in the account (encrypted on the server, never shown again) and
 * every device signed in to it searches with it; otherwise, or with **Keep in my account** off, it is kept on this
 * device and sent with each request. One kept on this device wins here. The desktop app has no SearXNG of its own, so
 * there the default is one on this computer's port 8888.
 */
export function SearchBackendSettings({ signedIn = false }: { signedIn?: boolean }) {
  const t = useTranslations("settings.searchBackend");
  const desktop = useDesktopBridge();
  const [device, setDevice] = useState(() => deviceSearchBackend());
  const [account, setAccount] = useState<AccountSearchView | null>(null);
  const shown: { kind: Choice; url?: string } | null = device ?? account;
  const [choice, setChoice] = useState<Choice>(device?.kind ?? "default");
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(device?.kind === "searxng" ? device.url : "");
  const [keep, setKeep] = useState(signedIn && !device);
  const [saving, setSaving] = useState<Saving>({ status: "idle" });
  useEffect(() => onDeviceSearchBackend(() => setDevice(deviceSearchBackend())), []);

  // The account's engine, read again when it changes (here or on another device).
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const read = () =>
      void loadAccountSearch().then(
        (a) => {
          if (!live) return;
          setAccount(a);
          // Nothing chosen on this device yet: show the account's choice.
          if (a && !deviceSearchBackend()) setChoice((c) => (c === "default" ? a.kind : c));
        },
        () => live && setAccount(null),
      );
    read();
    const off = onAccountSearch(read);
    return () => {
      live = false;
      off();
    };
  }, [signedIn]);

  const preset = choice === "default" || choice === "searxng" ? null : SEARCH_BACKENDS[choice];
  const toAccount = signedIn && keep;

  const keepIt = async (b: SearchBackend | null) => {
    if (!toAccount) {
      setDeviceSearchBackend(b);
      setSaving({ status: "idle" });
      return true;
    }
    setSaving({ status: "saving" });
    try {
      if (b) await saveAccountSearch(b);
      else if (account) await removeAccountSearch();
      // The account's engine is the one used: one kept on this device would win over it here.
      setDeviceSearchBackend(null);
      setSaving({ status: "idle" });
      return true;
    } catch (e) {
      setSaving({ status: "failed", error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };

  const save = async () => {
    if (choice === "default") {
      if (toAccount) await keepIt(null);
      else setDeviceSearchBackend(null);
      return;
    }
    if (choice === "searxng") {
      const b = normalizeSearchBackend({ kind: "searxng", url: address });
      if (!b || b.kind !== "searxng") return setSaving({ status: "failed", error: t("enterSearxngAddress") });
      if (await keepIt(b)) setAddress(b.url);
      return;
    }
    const b = normalizeSearchBackend({ kind: choice, key: key.trim() || (movable && device && "key" in device ? device.key : "") });
    if (!b) return setSaving({ status: "failed", error: t("pasteYourKey", { label: SEARCH_BACKENDS[choice].label }) });
    if (await keepIt(b)) setKey("");
  };
  // Where it is kept now and where saving would keep it: moving it is a change too.
  const where = device ? "device" : account ? "account" : null;
  const target = toAccount ? "account" : "device";
  // A key kept on this device can move to the account without typing it again (the account's never comes back).
  const movable = !!device && device.kind === choice && device.kind !== "searxng" && target === "account";
  const changed =
    choice === "default"
      ? !!where
      : choice === "searxng"
        ? !!address.trim() && (shown?.kind !== "searxng" || where !== target || (device?.kind === "searxng" && device.url !== address.trim()))
        : !!key.trim() || movable;

  const label = (k: Choice) => (k === "default" || k === "searxng" ? "SearXNG" : SEARCH_BACKENDS[k].label);
  const hint = device ? (
    device.kind === "searxng" ? (
      t("searchingWithOwnSearxng", { host: hostOf(device.url) })
    ) : (
      <>
        {t("searchingWith")} {SEARCH_BACKENDS[device.kind].label} {t("onYourOwnKey")} {SEARCH_BACKENDS[device.kind].label} {t("charges", { price: SEARCH_BACKENDS[device.kind].price })}
      </>
    )
  ) : account ? (
    account.kind === "searxng" ? (
      t("accountSearxng", { host: account.hint })
    ) : (
      t("accountKey", { label: label(account.kind), hint: account.hint, price: SEARCH_BACKENDS[account.kind].price })
    )
  ) : desktop ? (
    t("desktopDefault")
  ) : (
    t("neuralgtrSOwnSearch")
  );

  return (
    <Row title={t("searchWith")} hint={hint} stack>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value as Choice);
            setSaving({ status: "idle" });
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
            onKeyDown={(e) => e.key === "Enter" && changed && void save()}
            placeholder={account?.kind === "searxng" && !device ? t("addressSavedTypeTo", { host: account.hint }) : t("searxngAddressPlaceholder")}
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
            placeholder={shown?.kind === choice ? t("keySavedPasteTo") : t("apiKey", { label: preset.label })}
            aria-label={t("apiKey", { label: preset.label })}
            autoComplete="off"
            className={`${input} min-w-0 flex-1`}
          />
        )}
        <button type="button" onClick={() => void save()} disabled={!changed || saving.status === "saving"} className={`${secondaryBtn} disabled:opacity-40`}>
          {t("save")}
        </button>
      </div>
      {signedIn && choice !== "default" && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>
            {t("keepInMyAccount")}
            <span className="block text-xs text-muted">{keep ? t("keptInAccount") : t("keptOnThisDevice")}</span>
          </span>
          <Switch checked={keep} onChange={setKeep} label={t("keepInMyAccount")} />
        </div>
      )}
      {choice === "searxng" && <p className="text-xs text-muted">{desktop ? t("searxngNoteDesktop") : t("searxngNote")}</p>}
      {preset && (
        <p className="text-xs text-muted">
          {preset.price}.{" "}
          <a href={preset.keysUrl} target="_blank" rel="noreferrer" className="underline">
            {t("getA")} {preset.label} {t("key")}
          </a>
        </p>
      )}
      {saving.status === "failed" && <p className="text-sm text-red-600 dark:text-red-400">{saving.error}</p>}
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
