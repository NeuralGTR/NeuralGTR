"use client";

import { useFormatter, useTranslations } from "next-intl";

import { ArrowUpRightIcon, SparkleIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import type { WhatsNew } from "@/lib/desktop/whats-new";
import { absoluteUrl } from "@/lib/site-url";

import { Markdown } from "./markdown";

/**
 * What changed since the desktop app last ran (docs/product/desktop.md#whats-new-after-an-update): every release's notes,
 * newest first, as a timeline that scrolls between a fixed header and footer. Shown once after an update.
 */
export function WhatsNewDialog({ notes, onClose }: { notes: WhatsNew; onClose: () => void }) {
  const t = useTranslations("updates.whatsNew");
  const format = useFormatter();
  const { version, releases } = notes;
  const many = releases.length > 1;
  // Noon UTC, so the day is the release's day in every time zone.
  const day = (date: string) => format.dateTime(new Date(`${date}T12:00:00Z`), "short");

  return (
    <Modal open onClose={onClose} title={t("title")} hideTitle className="w-[min(38rem,calc(100vw-2rem))]">
      <header className="relative shrink-0 overflow-hidden border-b border-border px-7 pt-8 pb-6">
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full bg-accent-soft blur-2xl" />
        <div className="relative flex items-center gap-2 text-xs font-medium tracking-wide text-muted uppercase">
          <span className="animate-fade-up flex size-7 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <SparkleIcon size={14} />
          </span>
          {t("title")}
        </div>
        <h2 className="animate-fade-up relative mt-4 text-[26px] leading-tight font-semibold tracking-[-0.02em]" style={{ animationDelay: "60ms" }}>
          {t("heading", { version })}
        </h2>
        <p className="animate-fade-up relative mt-1.5 text-sm leading-6 text-muted" style={{ animationDelay: "120ms" }}>
          {many ? t("subtitleMany", { count: releases.length }) : t("subtitleOne")}
        </p>
      </header>

      <ol className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
        {releases.map((r, i) => (
          <li key={r.version} className="animate-fade-up relative flex gap-4 pb-8 last:pb-1" style={{ animationDelay: `${160 + i * 60}ms` }}>
            {many && (
              <span aria-hidden className="relative flex w-3 shrink-0 justify-center pt-1.5">
                <span className={`size-2.5 rounded-full ${i === 0 ? "bg-accent" : "border border-border bg-background"}`} />
                {i < releases.length - 1 && <span className="absolute top-5 -bottom-7 w-px bg-border" />}
              </span>
            )}
            <section className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <h3 className="text-base font-semibold tracking-tight">{r.name}</h3>
                <span className="rounded-full bg-accent-soft px-2 py-px text-[11.5px] leading-5 text-muted">
                  <time dateTime={r.date}>{day(r.date)}</time>
                </span>
                {r.version === version && many && <span className="text-[11.5px] font-medium text-muted">{t("current")}</span>}
              </div>
              <div className="mt-2.5 text-[14.5px]">{r.notes ? <Markdown text={r.notes} /> : <p className="text-sm text-muted">{t("noNotes")}</p>}</div>
            </section>
          </li>
        ))}
      </ol>

      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-7 py-4">
        <a
          href={absoluteUrl("/changelog")}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-9 items-center gap-1 text-sm text-muted hover:text-foreground"
        >
          {t("changelog")}
          <ArrowUpRightIcon size={13} />
        </a>
        <button
          type="button"
          onClick={onClose}
          data-autofocus
          className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85"
        >
          {t("done")}
        </button>
      </footer>
    </Modal>
  );
}
