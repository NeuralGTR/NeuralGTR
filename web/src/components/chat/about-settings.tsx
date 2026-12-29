"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { AlertIcon, ArrowUpIcon, ArrowUpRightIcon, CheckIcon, DownloadIcon, LogoMark, RefreshIcon } from "@/components/ui/icons";
import { useDesktopUpdates } from "@/hooks/use-desktop-updates";
import { ago, deviceName } from "@/lib/accounts/client";
import type { DeviceSession } from "@/lib/accounts/types";
import { BUILD_ID } from "@/lib/app-version";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { aboutUpdate, type AboutLine, type UpdateView } from "@/lib/desktop/update-status";
import { SOURCE_URL } from "@/lib/site";
import { absoluteUrl } from "@/lib/site-url";

import { secondaryBtn } from "./settings-controls";

const primaryBtn = "rounded-full bg-accent px-4 py-2 text-sm font-medium whitespace-nowrap text-accent-foreground transition-opacity hover:opacity-85";

/** How many of the account's devices About lists before "and more". */
const DEVICES_SHOWN = 5;

/**
 * Settings → About (docs/product/web.md#updates): which version this is, then, in the desktop app, its updates as one
 * line with one button (docs/product/desktop.md#updates), then, when signed in, the devices the account is signed in on
 * (Settings → Devices has the full list and signing out), then the links. In a browser the page is always the newest
 * build.
 */
export function AboutSettings({ desktop, devices, onDevices }: { desktop: boolean; devices: DeviceSession[] | null; onDevices: () => void }) {
  const t = useTranslations("settings.about");
  const updates = useDesktopUpdates();
  const v = desktop ? updates.view : null;
  const platform = desktop ? (desktopBridge()?.platform ?? "") : "";

  const links: { href: string; label: string }[] = [
    { href: absoluteUrl("/changelog"), label: t("changelog") },
    ...(SOURCE_URL ? [{ href: SOURCE_URL, label: t("sourceCode") }, { href: absoluteUrl("/contributors"), label: t("contributors") }] : []),
    { href: absoluteUrl("/privacy-policy"), label: t("privacyPolicy") },
    { href: absoluteUrl("/terms"), label: t("terms") },
  ];

  return (
    <div className="flex flex-col">
      <header className="flex items-center gap-4">
        <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-surface">
          <LogoMark size={30} />
        </span>
        <div className="min-w-0">
          <p className="text-lg font-semibold tracking-tight">{t("name")}</p>
          <p className="text-sm text-muted">
            {desktop
              ? v
                ? t("desktopVersion", { version: v.version, platform })
                : t("desktop", { platform })
              : BUILD_ID
                ? t("webBuild", { build: BUILD_ID.slice(0, 12) })
                : t("web")}
          </p>
        </div>
      </header>

      <div className="mt-6 border-t border-border py-5">
        {desktop ? (
          v ? (
            <UpdateLine view={v} refused={updates.refused} onCheck={updates.check} onRestart={updates.restart} />
          ) : (
            <p className="text-sm text-muted">{t("olderApp")}</p>
          )
        ) : (
          <p className="flex items-start gap-2.5 text-sm">
            <CheckIcon size={16} className="mt-0.5 shrink-0" />
            {t("webUpdates")}
          </p>
        )}
      </div>

      {devices && devices.length > 0 && <Devices devices={devices} onManage={onDevices} />}

      <nav aria-label={t("links")} className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-4 text-sm">
        {links.map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 text-muted hover:text-foreground max-sm:min-h-11">
            {l.label}
            <ArrowUpRightIcon size={13} />
          </a>
        ))}
      </nav>
      <p className="mt-2 text-xs leading-5 text-muted">{t("license")}</p>
    </div>
  );
}

const ICONS: Record<AboutLine, ReactNode> = {
  off: <AlertIcon size={16} />,
  notChecked: <CheckIcon size={16} />,
  upToDate: <CheckIcon size={16} />,
  checking: <RefreshIcon size={16} className="animate-spin" />,
  downloading: <RefreshIcon size={16} className="animate-spin" />,
  ready: <ArrowUpIcon size={16} />,
  failed: <AlertIcon size={16} />,
  rollingOut: <DownloadIcon size={16} />,
  systemUpdates: <DownloadIcon size={16} />,
  store: <DownloadIcon size={16} />,
  download: <DownloadIcon size={16} />,
  moved: <CheckIcon size={16} />,
  movedNewer: <DownloadIcon size={16} />,
};

/** The desktop app's updates: what is happening, in a line and a sentence, and the one thing to do about it. */
function UpdateLine({ view, refused, onCheck, onRestart }: { view: UpdateView; refused: string | null; onCheck: () => void; onRestart: () => void }) {
  const t = useTranslations("settings.about");
  const format = useFormatter();
  const { line, action } = aboutUpdate(view);
  const mac = desktopBridge()?.platform === "darwin";
  const next = view.newer?.version ?? "";
  const when = view.checkedAt === null ? "" : format.relativeTime(new Date(view.checkedAt), new Date());
  const title: Record<AboutLine, string> = {
    off: t("titles.off"),
    notChecked: t("titles.upToDate"),
    upToDate: t("titles.upToDate"),
    checking: t("titles.checking"),
    downloading: next ? t("titles.downloadingVersion", { version: next }) : t("titles.downloading"),
    ready: next ? t("titles.readyVersion", { version: next }) : t("titles.ready"),
    failed: t("titles.failed"),
    rollingOut: t("titles.available", { version: next }),
    systemUpdates: t("titles.available", { version: next }),
    store: t("titles.available", { version: next }),
    download: t("titles.available", { version: next }),
    moved: t("titles.moved"),
    movedNewer: t("titles.movedNewer", { version: next }),
  };
  const detail: Record<AboutLine, string> = {
    off: t("details.off"),
    notChecked: t("details.notChecked"),
    upToDate: t("details.upToDate", { when }),
    checking: t("details.checking"),
    downloading: t("details.downloading"),
    ready: t("details.ready"),
    failed: view.error ?? "",
    rollingOut: t("details.rollingOut"),
    systemUpdates: t("details.systemUpdates"),
    store: t("details.store"),
    download: t("details.download"),
    moved: t("details.moved"),
    movedNewer: mac ? `${t("details.movedNewer")} ${t("details.movedNewerOnMac")}` : t("details.movedNewer"),
  };
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div role="status" aria-live="polite" className="flex min-w-0 items-start gap-2.5">
        <span className={`mt-0.5 shrink-0 ${line === "failed" ? "text-danger" : ""}`}>{ICONS[line]}</span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{title[line]}</p>
          <p className="mt-0.5 text-[13px] leading-5 text-muted">{detail[line]}</p>
          {refused && <p className="mt-1 text-[13px] leading-5 text-danger">{refused}</p>}
        </div>
      </div>
      {action === "check" && (
        <button type="button" onClick={onCheck} className={`${secondaryBtn} shrink-0 max-sm:min-h-11`}>
          {line === "rollingOut" ? t("getItNow") : t("checkNow")}
        </button>
      )}
      {action === "restart" && (
        <button type="button" onClick={onRestart} className={`${primaryBtn} shrink-0 max-sm:min-h-11`}>
          {t("restart")}
        </button>
      )}
      {action === "download" && view.newer && (
        <a href={view.newer.url} target="_blank" rel="noreferrer" className={`${primaryBtn} shrink-0 text-center max-sm:min-h-11 max-sm:leading-7`}>
          {t("download")}
        </a>
      )}
    </div>
  );
}

/** The devices the account is signed in on, this one first: what each is and when it was last used. */
function Devices({ devices, onManage }: { devices: DeviceSession[]; onManage: () => void }) {
  const t = useTranslations("settings.about");
  const sorted = [...devices].sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt);
  const shown = sorted.slice(0, DEVICES_SHOWN);
  return (
    <section className="border-t border-border py-5">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-sm font-medium">{t("devices", { count: devices.length })}</h3>
        <button type="button" onClick={onManage} className="min-h-9 text-sm text-muted hover:text-foreground max-sm:min-h-11">
          {t("manageDevices")}
        </button>
      </div>
      <ul className="mt-2 flex flex-col">
        {shown.map((d) => (
          <li key={d.id} className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
            <span className="min-w-0 truncate">
              {deviceName(d.userAgent)}
              {d.admin && <span className="text-muted"> · {t("adminConsole")}</span>}
            </span>
            <span className="shrink-0 text-[13px] text-muted">{d.current ? t("thisDevice") : t("lastUsed", { ago: ago(d.lastSeenAt) })}</span>
          </li>
        ))}
      </ul>
      {sorted.length > shown.length && <p className="mt-1 text-[13px] text-muted">{t("moreDevices", { count: sorted.length - shown.length })}</p>}
    </section>
  );
}
