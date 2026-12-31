"use client";

import { useTranslations } from "next-intl";

import { ArrowUpRightIcon, CheckIcon, LogoMark } from "@/components/ui/icons";
import { ago, deviceName } from "@/lib/accounts/client";
import type { DeviceSession } from "@/lib/accounts/types";
import { BUILD_ID } from "@/lib/app-version";
import { SOURCE_URL } from "@/lib/site";
import { absoluteUrl } from "@/lib/site-url";

/** How many of the account's devices About lists before "and more". */
const DEVICES_SHOWN = 5;

/**
 * Settings → About (docs/product/web.md#updates): which build this is (a page is always the newest one), then,
 * when signed in, the devices the account is signed in on (Settings → Devices has the full list and signing out), then
 * the links.
 */
export function AboutSettings({ devices, onDevices }: { devices: DeviceSession[] | null; onDevices: () => void }) {
  const t = useTranslations("settings.about");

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
            {BUILD_ID ? t("webBuild", { build: BUILD_ID.slice(0, 12) }) : t("web")}
          </p>
        </div>
      </header>

      <p className="mt-6 flex items-start gap-2.5 border-t border-border py-5 text-sm">
        <CheckIcon size={16} className="mt-0.5 shrink-0" />
        {t("webUpdates")}
      </p>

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
