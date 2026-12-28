"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";

import { AlertIcon, TrashIcon } from "@/components/ui/icons";
import { IMPORT_IDLE, importTransition } from "@/lib/browser/import-machine";
import { hostOf } from "@/lib/browser/panel";
import type { BrowserExtensionInfo, BrowserSettingsInfo, ImportBlock, ImportLook, ImportResult, ImportSource } from "@/lib/browser/state";
import { desktopCall } from "@/lib/desktop/desktop-bridge";

import { Group, Row, Switch, input, secondaryBtn } from "./settings-controls";

/** At most this many sites in one import (MAX_IMPORT_SITES in desktop/src/code/browser-import.ts, which enforces it). */
const MAX_SITES = 25;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");
const view = <T,>(op: Record<string, unknown>) => desktopCall<T>("code:browser-view", op);
const btn = `${secondaryBtn} max-md:min-h-11 disabled:opacity-40`;

/**
 * Settings → Browser (docs/product/code.md#the-browser-profile): the built-in browser's saved profile, in the desktop
 * app. Every change that reads another browser, adds an extension or clears data is confirmed in the main process's
 * own dialog; this page only asks for it and shows what came of it.
 */
export function BrowserSettings() {
  const t = useTranslations("settings.browser");
  const [info, setInfo] = useState<BrowserSettingsInfo | null>(null);
  const [extensions, setExtensions] = useState<BrowserExtensionInfo[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"clear" | "extension" | null>(null);

  useEffect(() => {
    let live = true;
    void view<BrowserSettingsInfo>({ op: "settings" }).then(
      (i) => live && setInfo(i),
      (e: unknown) => live && setError(errorText(e)),
    );
    void view<BrowserExtensionInfo[]>({ op: "extensions" }).then(
      (l) => live && setExtensions(l),
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const change = (op: Record<string, unknown>) => {
    setError("");
    void view<BrowserSettingsInfo>(op).then(setInfo, (e: unknown) => setError(errorText(e)));
  };
  const extension = async (op: Record<string, unknown>) => {
    setError("");
    setBusy("extension");
    try {
      setExtensions(await view<BrowserExtensionInfo[]>(op));
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(null);
  };
  const clear = async () => {
    setError("");
    setNote("");
    setBusy("clear");
    try {
      const { cleared } = await view<{ cleared: boolean }>({ op: "clear" });
      if (cleared) {
        setNote(t("cleared"));
        setInfo(await view<BrowserSettingsInfo>({ op: "settings" }));
      }
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(null);
  };

  if (!info)
    return error ? (
      <p role="alert" className="flex items-start gap-2 rounded-2xl border border-danger/30 px-4 py-3 text-sm text-danger">
        <AlertIcon size={16} className="mt-0.5 shrink-0" />
        <span className="min-w-0 break-words">{t("cantLoad", { error })}</span>
      </p>
    ) : (
      <div role="status" aria-label={t("loading")} className="flex flex-col gap-3">
        <span className="h-24 animate-pulse rounded-2xl bg-surface" />
        <span className="h-40 animate-pulse rounded-2xl bg-surface" />
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <p className="px-1 text-sm leading-6 text-muted">{t("intro")}</p>
      {error && (
        <p role="alert" className="rounded-2xl border border-danger/30 px-4 py-3 text-sm break-words text-danger">
          {error}
        </p>
      )}
      <Group>
        <Row title={t("searchEngine")} hint={t("searchEngineHint")}>
          <select value={info.engine} onChange={(e) => change({ op: "engine", engine: e.target.value })} aria-label={t("searchEngine")} className={`${input} sm:w-48`}>
            {info.engines.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </Row>
      </Group>

      <Group title={t("signIns")} hint={t("signInsHint")}>
        <ImportSignIns />
      </Group>

      <Group title={t("sites")} hint={t("sitesHint")}>
        {!info.sites.length ? (
          <p className="py-4 text-sm text-muted">{t("noSites")}</p>
        ) : (
          <ul>
            {info.sites.map((s) => (
              <Item
                key={`${s.project} ${s.site}`}
                title={hostOf(s.site)}
                hint={[s.name, s.always ? t("always") : t("untilYouQuit")].filter(Boolean).join(" · ")}
                action={t("remove")}
                label={t("removeNamed", { name: hostOf(s.site) })}
                onAction={() => change({ op: "forget-site", site: s.site, of: s.project })}
              />
            ))}
          </ul>
        )}
      </Group>

      <Group title={t("permissions")} hint={t("permissionsHint")}>
        {!info.permissions.length ? (
          <p className="py-4 text-sm text-muted">{t("noPermissions")}</p>
        ) : (
          <ul>
            {info.permissions.map((p) => (
              <Item
                key={`${p.site} ${p.permission}`}
                title={hostOf(p.site)}
                hint={p.allowed ? t("allowedTo", { permission: p.permission }) : t("refusedTo", { permission: p.permission })}
                action={t("askAgain")}
                label={t("askAgainNamed", { name: hostOf(p.site) })}
                onAction={() => change({ op: "forget-permission", site: p.site, permission: p.permission })}
              />
            ))}
          </ul>
        )}
      </Group>

      <Group title={t("extensions")} hint={t("extensionsHint")}>
        {!extensions ? (
          <p role="status" className="py-4 text-sm text-muted">
            {t("loading")}
          </p>
        ) : (
          extensions.length > 0 && (
            <ul>
              {extensions.map((x) => (
                <Item
                  key={x.id}
                  title={x.name}
                  hint={x.changed ? t("extensionChanged") : x.failed ? t("extensionFailed") : `${t("version", { version: x.version })} · ${x.everySite ? t("extensionEverySite") : x.sites.length ? t("extensionSites", { sites: x.sites.join(", "), more: x.more }) : t("extensionNoSites")}`}
                  bad={x.failed}
                  extra={<Switch checked={x.on} onChange={(on) => busy === null && void extension({ op: "extension-switch", id: x.id, on })} label={t("extensionUse", { name: x.name })} />}
                  action={t("remove")}
                  label={t("removeNamed", { name: x.name })}
                  disabled={busy !== null}
                  onAction={() => void extension({ op: "extension-remove", id: x.id })}
                />
              ))}
            </ul>
          )
        )}
        <div className="flex flex-col items-start gap-2 border-t border-border py-4 first:border-0">
          <button type="button" disabled={busy !== null} onClick={() => void extension({ op: "extension-add" })} className={btn}>
            {busy === "extension" ? t("working") : t("addExtension")}
          </button>
          <p className="text-xs leading-5 text-muted">{t("extensionLimits")}</p>
        </div>
      </Group>

      <Group title={t("clearTitle")} tone="danger">
        <Row title={t("clearData")} hint={t("clearHint")}>
          <button type="button" disabled={busy !== null} onClick={() => void clear()} className={`${btn} flex items-center justify-center gap-2 border-danger/40 text-danger`}>
            <TrashIcon size={15} />
            {busy === "clear" ? t("working") : t("clear")}
          </button>
          {note && (
            <p role="status" className="text-xs text-muted">
              {note}
            </p>
          )}
        </Row>
      </Group>
    </div>
  );
}

function Item({ title, hint, action, label, onAction, disabled, bad, extra }: { title: string; hint: string; action: string; label: string; onAction: () => void; disabled?: boolean; bad?: boolean; extra?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 border-b border-border py-3 last:border-0">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{title}</span>
        <span className={`block text-xs break-words ${bad ? "text-danger" : "text-muted"}`}>{hint}</span>
      </span>
      {extra}
      <button type="button" onClick={onAction} disabled={disabled} aria-label={label} className={`${btn} shrink-0`}>
        {action}
      </button>
    </li>
  );
}

/** Copying sign-ins from another browser on this computer (docs/product/code.md#importing-sign-ins). */
function ImportSignIns() {
  const t = useTranslations("settings.browser");
  const [sources, setSources] = useState<ImportSource[] | null>(null);
  const [state, dispatch] = useReducer(importTransition, IMPORT_IDLE);
  const [filter, setFilter] = useState("");
  const runs = useRef(0);

  useEffect(() => {
    let live = true;
    void view<ImportSource[]>({ op: "import-sources" }).then(
      (s) => live && setSources(s),
      () => live && setSources([]),
    );
    return () => {
      live = false;
    };
  }, []);

  const nameOf = (id: string) => sources?.find((s) => s.id === id)?.name ?? id;
  const look = (browser: string) => {
    const run = ++runs.current;
    setFilter("");
    dispatch({ type: "look", browser, run });
    void view<ImportLook>({ op: "import-look", browser }).then(
      (found) => dispatch({ type: "looked", run, found }),
      (e: unknown) => dispatch({ type: "failed", run, error: errorText(e) }),
    );
  };
  const why = (reason: ImportBlock, browser: string) =>
    ({
      appBound: t("blocked.appBound", { browser }),
      keychain: t("blocked.keychain", { browser }),
      safari: t("blocked.safari"),
      unreadable: t("blocked.unreadable", { browser }),
      empty: t("blocked.empty", { browser }),
    })[reason];

  if (!sources)
    return (
      <p role="status" className="py-4 text-sm text-muted">
        {t("loading")}
      </p>
    );

  if (state.step === "picking") {
    const profile = state.profiles.find((p) => p.id === state.profile);
    const words = filter.trim().toLowerCase();
    const sites = (profile?.sites ?? []).filter((s) => s.site.includes(words));
    const full = state.picked.length >= MAX_SITES;
    return (
      <div className="flex flex-col gap-3 py-4">
        <p className="text-sm font-medium">{t("pickSites", { browser: nameOf(state.browser) })}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          {state.profiles.length > 1 && (
            <select value={state.profile} onChange={(e) => dispatch({ type: "profile", id: e.target.value })} aria-label={t("profile")} className={`${input} sm:w-48`}>
              {state.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("filterSites")} aria-label={t("filterSites")} className={input} />
        </div>
        <ul className="max-h-72 overflow-y-auto rounded-xl border border-border p-1">
          {sites.map((s) => {
            const on = state.picked.includes(s.site);
            return (
              <li key={s.site}>
                <label className={`flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm hover:bg-hover max-md:min-h-11 ${!on && full ? "opacity-40" : ""}`}>
                  <input type="checkbox" checked={on} disabled={!on && full} onChange={() => dispatch({ type: "toggle", site: s.site, max: MAX_SITES })} className="size-4 shrink-0 accent-accent" />
                  <span className="min-w-0 flex-1 truncate">{s.site}</span>
                  <span className="shrink-0 text-xs text-muted">{t("cookies", { count: s.cookies })}</span>
                </label>
              </li>
            );
          })}
          {!sites.length && <li className="px-3 py-4 text-sm text-muted">{t("noSitesFound")}</li>}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!state.picked.length}
            onClick={() => {
              const run = ++runs.current;
              const { browser, profile: id, picked } = state;
              dispatch({ type: "import", run });
              void view<ImportResult>({ op: "import", browser, profile: id, sites: picked }).then(
                (result) => dispatch({ type: "imported", run, result }),
                (e: unknown) => dispatch({ type: "failed", run, error: errorText(e) }),
              );
            }}
            className="rounded-full bg-accent px-4 py-2 text-sm text-accent-foreground disabled:opacity-40 max-md:min-h-11"
          >
            {t("importSites", { count: state.picked.length })}
          </button>
          <button type="button" onClick={() => dispatch({ type: "close" })} className={btn}>
            {t("cancel")}
          </button>
          <span className="text-xs text-muted">{t("atMost", { max: MAX_SITES })}</span>
        </div>
      </div>
    );
  }

  const working = state.step === "looking" || state.step === "importing";
  return (
    <div className="flex flex-col gap-3 py-4">
      {!sources.length ? (
        <p className="text-sm text-muted">{t("noBrowsers")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {sources.map((s) => (
            <li key={s.id} className="flex items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{s.name}</span>
                {s.blocked && <span className="mt-0.5 block text-xs leading-5 text-muted">{why(s.blocked, s.name)}</span>}
              </span>
              {!s.blocked && (
                <button type="button" disabled={working} onClick={() => look(s.id)} aria-label={t("importFrom", { browser: s.name })} className={`${btn} shrink-0`}>
                  {working && state.browser === s.id ? t("working") : t("chooseSites")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {state.step === "done" && (
        <p role="status" className="rounded-xl bg-surface px-3 py-2.5 text-sm">
          {t("imported", { count: state.imported, browser: nameOf(state.browser) })} {state.skipped > 0 && t("skipped", { count: state.skipped })}
        </p>
      )}
      {state.step === "blocked" && (
        <p role="alert" className="rounded-xl bg-surface px-3 py-2.5 text-sm">
          {why(state.reason, nameOf(state.browser))}
        </p>
      )}
      {state.step === "failed" && (
        <p role="alert" className="text-sm break-words text-danger">
          {state.error}
        </p>
      )}
    </div>
  );
}
