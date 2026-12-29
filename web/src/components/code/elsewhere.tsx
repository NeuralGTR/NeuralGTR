"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Fragment, useSyncExternalStore, type ReactNode } from "react";

import { FolderIcon, MonitorIcon } from "@/components/ui/icons";
import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { comeBack, showElsewhere, useElsewhere } from "@/lib/elsewhere/link";
import { targetName } from "@/lib/elsewhere/target";

const ElsewhereDialog = dynamic(() => import("./elsewhere-dialog").then((m) => m.ElsewhereDialog), { ssr: false });

/** Only the desktop app reaches other computers this way. */
const useDesktop = () =>
  useSyncExternalStore(
    () => () => {},
    () => !!desktopBridge(),
    () => false,
  );

/**
 * Projects over SSH and in WSL in the desktop app (docs/product/remote.md#projects-over-ssh-and-in-wsl): holds the dialog,
 * and makes the Code workspace anew when it changes to another computer, whose projects and sessions are its own.
 */
export function ElsewhereFrame({ children }: { children: ReactNode }) {
  const e = useElsewhere();
  return (
    <>
      <Fragment key={e.view}>{children}</Fragment>
      {e.dialog && <ElsewhereDialog />}
    </>
  );
}

/** Beside **Open folder** where no project is open. */
export function ElsewhereButton() {
  const t = useTranslations("code.elsewhere");
  const e = useElsewhere();
  if (!useDesktop()) return null;
  return (
    <button type="button" onClick={() => showElsewhere(true)} className="flex min-h-11 items-center justify-center gap-2 rounded-full border border-border px-5 text-sm font-medium hover:bg-hover">
      <MonitorIcon size={16} /> {e.on && e.target ? t("openFolderOn", { name: targetName(e.target) }) : t("open")}
    </button>
  );
}

/** In Code's sidebar: the way in, and, while Code works on another computer, which one, how the connection is, and back. */
export function ElsewhereNav() {
  const t = useTranslations("code.elsewhere");
  const e = useElsewhere();
  if (!useDesktop()) return null;
  if (!e.on || !e.target)
    return (
      <button type="button" onClick={() => showElsewhere(true)} className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-left text-sm font-medium hover:bg-hover">
        <MonitorIcon size={17} />
        {t("open")}
      </button>
    );
  const name = targetName(e.target);
  const live = e.link?.status === "live";
  return (
    <section aria-label={t("workingOn", { name })} className="mb-1 flex flex-col gap-1 rounded-xl border border-border bg-surface p-2">
      <div className="flex min-w-0 items-center gap-2 px-1 pt-1">
        <MonitorIcon size={16} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={name}>
          {name}
        </span>
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted">{e.target.kind === "wsl" ? t("wsl") : t("ssh")}</span>
      </div>
      <p role="status" className="flex items-center gap-2 px-1 text-xs text-muted">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${live ? "bg-emerald-500" : "animate-pulse bg-amber-500"}`} />
        {live ? t("connected") : t("reconnecting")}
      </p>
      <button type="button" disabled={!live} onClick={() => showElsewhere(true)} className="flex min-h-10 items-center gap-2 rounded-lg px-1 text-left text-sm hover:bg-hover disabled:opacity-50">
        <FolderIcon size={16} /> {t("openFolderThere")}
      </button>
      <button type="button" onClick={() => comeBack()} className="min-h-10 rounded-lg px-1 text-left text-sm text-muted hover:bg-hover hover:text-foreground">
        {t("back")}
      </button>
    </section>
  );
}
