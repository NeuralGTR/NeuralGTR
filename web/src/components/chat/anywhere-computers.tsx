"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { MonitorIcon, TrashIcon } from "@/components/ui/icons";
import { useAnywhereJoin, useComputers, useSharingComputers } from "@/hooks/use-anywhere";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import type { AnywhereComputer } from "@/lib/models/anywhere";
import { forgetComputer, refreshComputer } from "@/lib/pairing/anywhere-client";

import { input, secondaryBtn } from "./settings-controls";

const card = "flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-background";
const b = (chunks: ReactNode) => <b className="font-medium text-foreground">{chunks}</b>;

/**
 * Settings → Models → Your computers, in the browser and the desktop app (docs/product/local-anywhere.md#on-the-other-device):
 * the computers whose local models this device uses, the account's others that offer theirs, and how to connect one
 * (by its code, or by pasting the link under it).
 */
export function AnywhereComputers() {
  const t = useTranslations("anywhere.computers");
  const { computers, reach } = useComputers();
  const { list, relay } = useSharingComputers();
  const { state, join } = useAnywhereJoin();
  const kept = new Set(computers.map((c) => (c as AnywhereComputer & { account?: string }).account).filter(Boolean));
  const others = list.status === "ready" ? list.computers.filter((c) => c.online && !kept.has(c.id)) : [];
  const [link, setLink] = useState("");
  const desktop = useDesktopBridge();

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm leading-5 text-muted">{t("intro")}</p>
      {!relay && <p className="rounded-2xl bg-surface px-4 py-3 text-sm leading-5 text-muted">{t("relayOff")}</p>}
      {computers.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="px-1 text-sm font-semibold">{t("connected")}</h3>
          <ul className={card}>
            {computers.map((c) => {
              const status = reach[c.id] ?? "idle";
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <MonitorIcon size={18} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate text-sm font-medium">{c.name}</p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted" aria-live="polite">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={`size-1.5 rounded-full ${status === "live" ? "bg-emerald-500" : status === "connecting" ? "animate-pulse bg-muted" : "bg-border"}`} aria-hidden />
                        {t("reach", { status })}
                      </span>
                      <span title={c.models.map((m) => m.id).join("\n")}>{t("models", { count: c.models.length })}</span>
                      {c.guest && <span title={t("guestNote")}>{t("guestOf")}</span>}
                      {c.guest?.left !== undefined && <span>{t("guestLeft", { left: c.guest.left, perDay: c.guest.perDay })}</span>}
                      {c.guest?.until && <span>{t("guestUntil", { when: new Date(c.guest.until) })}</span>}
                    </p>
                  </div>
                  <button type="button" disabled={status === "connecting"} aria-label={t("checkName", { name: c.name })} onClick={() => void refreshComputer(c.id).catch(() => undefined)} className={`${secondaryBtn} disabled:opacity-50`}>
                    {t("check")}
                  </button>
                  <button
                    type="button"
                    aria-label={t("remove", { name: c.name })}
                    title={t("remove", { name: c.name })}
                    onClick={() => window.confirm(t("confirmRemove", { name: c.name })) && void forgetComputer(c.id)}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-danger"
                  >
                    <TrashIcon size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="px-1 text-sm font-semibold">{t("account")}</h3>
          <ul className={card}>
            {others.map((c) => {
              const asking = state.status === "asking" && state.account === c.id;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <MonitorIcon size={18} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{c.name}</p>
                    {asking && state.code && <p className="text-xs leading-5 text-muted">{t("allow", { code: state.code })}</p>}
                  </div>
                  <button
                    type="button"
                    disabled={state.status === "asking" || !relay}
                    onClick={() => join({ offer: { room: c.room, desktopKey: c.key }, account: c.id })}
                    className={`${secondaryBtn} disabled:opacity-50`}
                  >
                    {asking ? t("asking") : t("ask")}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) join({ link, account: null });
        }}
      >
        <h3 className="px-1 text-sm font-semibold">{t("linkTitle")}</h3>
        <p className="px-1 text-sm leading-5 text-muted">{t("linkHint")}</p>
        <div className="flex gap-2">
          <input value={link} onChange={(e) => setLink(e.target.value)} aria-label={t("linkLabel")} placeholder={t("linkLabel")} spellCheck={false} autoComplete="off" className={`${input} min-w-0 flex-1`} />
          <button type="submit" disabled={state.status === "asking" || !link.trim()} className={`${secondaryBtn} disabled:opacity-50`}>
            {state.status === "asking" && state.account === null ? t("asking") : t("linkConnect")}
          </button>
        </div>
      </form>
      {state.status === "connected" && <p role="status" className="text-sm leading-5 text-muted">{t("joined", { name: state.name, count: state.models })}</p>}
      {state.status === "failed" && (
        <p role="alert" className="text-sm leading-5 text-danger">
          {state.error}
        </p>
      )}
      <section className="flex flex-col gap-3 rounded-2xl bg-surface px-4 py-4">
        <h3 className="text-sm font-semibold">{t("howTitle")}</h3>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-5 text-muted">
          <li>{t.rich("stepOpen", { b })}</li>
          <li>{t.rich("stepOn", { b })}</li>
          <li>{t.rich("stepScan", { b })}</li>
        </ol>
        {!desktop && (
          <Link href="/download" className={`${secondaryBtn} self-start bg-background`}>
            {t("download")}
          </Link>
        )}
      </section>
    </div>
  );
}
