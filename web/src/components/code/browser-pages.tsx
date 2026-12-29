"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";

import { AlertIcon, ClockIcon, CloseIcon, DownloadIcon, FileIcon, GlobeIcon, KeyIcon, LockIcon, MonitorIcon, SearchIcon } from "@/components/ui/icons";
import { hostOf, recentSites, shortAddress, type Connection } from "@/lib/browser/panel";
import { siteOf } from "@/lib/browser/policy";
import type { BrowserDownload, BrowserSettingsInfo, BrowserState, Visit } from "@/lib/browser/state";

import { iconBtn, pillBtn } from "./browser-chrome";

/** What the built-in browser draws itself, in the place of a page (docs/product/code.md#the-agent-browser). */

/** A page of the browser's own, with a title and the way back to the website. */
function Sheet({ title, action, onClose, children }: { title: string; action?: ReactNode; onClose: () => void; children: ReactNode }) {
  const t = useTranslations("code.browserPanel");
  return (
    <section aria-label={title} className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 px-4 py-2.5">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h3>
        {action}
        <button type="button" onClick={onClose} aria-label={t("backToThePage")} title={t("backToThePage")} className={iconBtn}>
          <CloseIcon size={14} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">{children}</div>
    </section>
  );
}

function Empty({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 px-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-surface text-muted">{icon}</span>
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-sm text-xs leading-5 text-muted">{hint}</p>}
      {children}
    </div>
  );
}

/** A new tab: the sites opened last, and what this browser is for when there are none. */
export function StartPage({ load, onOpen, onSignIns }: { load: () => Promise<Visit[]>; onOpen: (url: string) => void; onSignIns?: () => void }) {
  const t = useTranslations("code.browserPanel");
  const [visits, setVisits] = useState<Visit[] | null>(null);
  useEffect(() => {
    let live = true;
    void load().then((v) => live && setVisits(v));
    return () => {
      live = false;
    };
    // Loaded once each time a new tab is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sites = recentSites(visits ?? []);
  return (
    <div className="h-full overflow-y-auto bg-background">
      <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center gap-6 px-6 py-8">
        <div className="text-center">
          <h3 className="text-lg font-semibold">{t("browseWithYourAgent")}</h3>
          <p className="mx-auto mt-1.5 max-w-sm text-[13px] leading-5 text-muted">{t.rich("startHint", { code: (chunks) => <code className="font-mono">{chunks}</code> })}</p>
        </div>
        {!visits ? (
          <div aria-label={t("loading")} role="status" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="h-20 animate-pulse rounded-2xl bg-surface" />
            ))}
          </div>
        ) : (
          sites.length > 0 && (
            <div className="flex flex-col gap-2">
              <h4 className="px-1 text-xs font-medium text-muted">{t("recentSites")}</h4>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {sites.map((s) => (
                  <li key={s.site} className="min-w-0">
                    <button type="button" onClick={() => onOpen(s.site)} className="flex h-20 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-border px-2 transition-colors hover:bg-hover">
                      <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-ink uppercase">
                        {s.name.slice(0, 1)}
                      </span>
                      <span className="w-full truncate text-center text-xs">{s.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )
        )}
        {onSignIns && (
          <button type="button" onClick={onSignIns} className="flex items-center gap-3 rounded-2xl border border-border px-4 py-3 text-left transition-colors hover:bg-hover">
            <KeyIcon size={18} className="shrink-0 text-muted" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{t("bringYourSignIns")}</span>
              <span className="mt-0.5 block text-xs leading-4 text-muted">{t("bringYourSignInsHint")}</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Why a page didn't load. A certificate that isn't valid has no way past it, and says so. */
export function ProblemPage({ problem, onRetry }: { problem: NonNullable<BrowserState["problem"]>; onRetry: () => void }) {
  const t = useTranslations("code.browserPanel");
  const site = hostOf(problem.url);
  const words = {
    certificate: [t("problem.certificate", { site }), t("problem.certificateHint")],
    blocked: [t("problem.blocked", { site }), t("problem.blockedHint")],
    notFound: [t("problem.notFound", { site }), t("problem.notFoundHint")],
    offline: [t("problem.offline"), t("problem.offlineHint")],
    failed: [t("problem.failed", { site }), t("problem.failedHint")],
  }[problem.kind];
  return (
    <div role="alert" className="h-full bg-background">
      <Empty icon={<AlertIcon size={20} className={problem.kind === "certificate" ? "text-danger" : ""} />} title={words[0]} hint={words[1]}>
        <p className="font-mono text-[11px] text-muted">{problem.code}</p>
        {problem.kind !== "blocked" && (
          <button type="button" onClick={onRetry} className={`${pillBtn} mt-1`}>
            {t("tryAgain")}
          </button>
        )}
      </Empty>
    </div>
  );
}

export function DownloadsPage({ list, onShow, onCancel, onClose }: { list: BrowserDownload[]; onShow: (id: string) => void; onCancel: (id: string) => void; onClose: () => void }) {
  const t = useTranslations("code.browserPanel");
  const format = useFormatter();
  const size = (n: number) =>
    n < 1024 * 1024
      ? format.number(Math.max(n ? 1 : 0, Math.round(n / 1024)), { style: "unit", unit: "kilobyte" })
      : format.number(n / 1024 / 1024, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
  const says = (d: BrowserDownload) => {
    switch (d.state) {
      case "asking":
        return t("download.asking");
      case "running":
        return d.total ? t("download.running", { done: size(d.received), total: size(d.total) }) : size(d.received);
      case "done":
        return d.unmarked ? t("download.unmarked") : size(d.received);
      case "failed":
        return t("download.failed");
      case "cancelled":
        return t("download.cancelled");
    }
  };
  return (
    <Sheet title={t("downloads")} onClose={onClose}>
      {!list.length ? (
        <Empty icon={<DownloadIcon size={18} />} title={t("noDownloads")} hint={t("noDownloadsHint")} />
      ) : (
        <ul className="flex flex-col">
          {list.map((d) => (
            <li key={d.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface text-muted">
                <FileIcon size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-sm ${d.state === "cancelled" ? "text-muted line-through" : ""}`}>{d.name}</span>
                <span className={`block truncate text-xs ${d.state === "failed" || d.unmarked ? "text-danger" : "text-muted"}`}>
                  {says(d)} · {d.site}
                </span>
                {d.state === "running" && (
                  <span role="progressbar" aria-label={d.name} aria-valuenow={d.total ? Math.round((d.received / d.total) * 100) : undefined} aria-valuemin={0} aria-valuemax={100} className="mt-1.5 block h-1 overflow-hidden rounded-full bg-border">
                    <span className={`block h-full rounded-full bg-accent transition-[width] ${d.total ? "" : "w-1/3 animate-pulse"}`} style={d.total ? { width: `${Math.min(100, (d.received / d.total) * 100)}%` } : undefined} />
                  </span>
                )}
              </span>
              {d.state === "done" && (
                <button type="button" onClick={() => onShow(d.id)} className={pillBtn}>
                  {t("showInFolder")}
                </button>
              )}
              {d.state === "running" && (
                <button type="button" onClick={() => onCancel(d.id)} className={pillBtn}>
                  {t("cancel")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

export function HistoryPage({ search, onOpen, onClear, onClose }: { search: (words: string) => Promise<Visit[]>; onOpen: (url: string) => void; onClear: () => Promise<unknown>; onClose: () => void }) {
  const t = useTranslations("code.browserPanel");
  const format = useFormatter();
  const [words, setWords] = useState("");
  const [list, setList] = useState<Visit[] | null>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    let live = true;
    void search(words).then((v) => live && setList(v));
    return () => {
      live = false;
    };
    // `search` is made anew each render; the words are what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words]);
  const days = new Map<string, Visit[]>();
  for (const v of list ?? []) {
    const day = format.dateTime(new Date(v.at), { dateStyle: "medium" });
    days.set(day, [...(days.get(day) ?? []), v]);
  }
  return (
    <Sheet
      title={t("history")}
      onClose={onClose}
      action={
        list && (list.length > 0 || words) ? (
          sure ? (
            <button
              type="button"
              autoFocus
              onBlur={() => setSure(false)}
              onClick={() => {
                setSure(false);
                void onClear().then(() => setList([]));
              }}
              className={`${pillBtn} border-danger/40 text-danger`}
            >
              {t("clearAllHistory")}
            </button>
          ) : (
            <button type="button" onClick={() => setSure(true)} className={pillBtn}>
              {t("clearHistory")}
            </button>
          )
        ) : undefined
      }
    >
      <label className="mx-2 mb-2 flex h-9 items-center gap-2 rounded-full border border-border px-3 focus-within:border-foreground/40">
        <SearchIcon size={14} className="shrink-0 text-muted" />
        <input value={words} onChange={(e) => setWords(e.target.value)} placeholder={t("searchHistory")} aria-label={t("searchHistory")} className="min-w-0 flex-1 bg-transparent text-xs outline-none" />
      </label>
      {!list ? (
        <p role="status" className="px-3 py-4 text-xs text-muted">
          {t("loading")}
        </p>
      ) : !list.length ? (
        <Empty icon={<ClockIcon size={18} />} title={words ? t("nothingFound") : t("noHistory")} hint={words ? undefined : t("noHistoryHint")} />
      ) : (
        [...days].map(([day, visits]) => (
          <div key={day}>
            <h4 className="px-3 pt-3 pb-1 text-xs font-medium text-muted">{day}</h4>
            {visits.map((v) => (
              <button key={v.url} type="button" onClick={() => onOpen(v.url)} className="flex min-h-10 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-hover">
                <span className="w-12 shrink-0 text-[11px] text-muted tabular-nums">{format.dateTime(new Date(v.at), { timeStyle: "short" })}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs">{v.title || hostOf(v.url)}</span>
                  <span className="block truncate text-[11px] text-muted">{shortAddress(v.url)}</span>
                </span>
              </button>
            ))}
          </div>
        ))
      )}
    </Sheet>
  );
}

/** The words for a permission a website can ask for. */
export function usePermissionName() {
  const t = useTranslations("code.browserPanel");
  return (permission: string) => t("permissionName", { permission });
}

/** What pressing the padlock shows: the connection, whether the agent may use the site, and what the site was allowed. */
export function SiteInfo({ url, connection, load, onForget, onForgetPermission, onSettings }: { url: string; connection: Connection; load: () => Promise<BrowserSettingsInfo | null>; onForget: (site: string) => Promise<BrowserSettingsInfo | null>; onForgetPermission: (site: string, permission: string) => Promise<BrowserSettingsInfo | null>; onSettings?: () => void }) {
  const t = useTranslations("code.browserPanel");
  const permissionName = usePermissionName();
  const [info, setInfo] = useState<BrowserSettingsInfo | null>(null);
  useEffect(() => {
    let live = true;
    void load().then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
    // Loaded for each address it is opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  const site = siteOf(url);
  const says = {
    secure: [t("secure"), t("secureHint")],
    insecure: [t("notSecure"), t("notSecureHint")],
    local: [t("onThisComputer"), t("onThisComputerHint")],
    certificate: [t("notPrivate"), t("problem.certificateHint")],
  }[connection];
  const bad = connection === "insecure" || connection === "certificate";
  const agent = info?.sites.find((s) => s.site === site);
  const permissions = info?.permissions.filter((p) => p.site === site) ?? [];
  const row = "flex min-h-8 items-center gap-3 text-xs";
  return (
    <section aria-label={t("aboutThisSite", { connection: says[0] })} className="flex max-h-72 shrink-0 flex-col gap-1.5 overflow-y-auto border-b border-border bg-background px-4 py-3">
      <div className="flex gap-3">
        <span className={`mt-0.5 shrink-0 ${bad ? "text-danger" : "text-muted"}`}>{bad ? <AlertIcon size={16} /> : connection === "local" ? <MonitorIcon size={16} /> : <LockIcon size={16} />}</span>
        <div className="min-w-0 text-xs">
          <p className="truncate text-sm font-medium">{hostOf(url)}</p>
          <p className="mt-0.5 leading-5 text-muted">
            <b className={`font-medium ${bad ? "text-danger" : "text-foreground"}`}>{says[0]}.</b> {says[1]}
          </p>
        </div>
      </div>
      {connection !== "local" &&
        site &&
        (!info ? (
          <p role="status" className="text-xs text-muted">
            {t("loading")}
          </p>
        ) : (
          <div className="mt-1 flex flex-col border-t border-border pt-1.5">
            <div className={row}>
              <span className="min-w-0 flex-1">{agent ? (agent.always ? t("agentAlwaysMay") : t("agentMayForNow")) : t("agentAsksFirst")}</span>
              {agent && (
                <button type="button" onClick={() => void onForget(site).then(setInfo)} className={pillBtn}>
                  {t("askAgain")}
                </button>
              )}
            </div>
            {permissions.map((p) => (
              <div key={p.permission} className={row}>
                <span className="min-w-0 flex-1">
                  {permissionName(p.permission)}: {p.allowed ? t("allowed") : t("notAllowed")}
                </span>
                <button type="button" onClick={() => void onForgetPermission(site, p.permission).then(setInfo)} className={pillBtn}>
                  {t("askAgain")}
                </button>
              </div>
            ))}
            {!permissions.length && <p className={`${row} text-muted`}>{t("noPermissions")}</p>}
          </div>
        ))}
      {onSettings && (
        <button type="button" onClick={onSettings} className="flex items-center gap-1.5 self-start text-xs text-accent-ink hover:underline">
          <GlobeIcon size={12} />
          {t("browserSettings")}
        </button>
      )}
    </section>
  );
}
