"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";

import { useAnalyticsChoice } from "@/hooks/use-analytics-choice";

/**
 * The website's and docs' footer link to the analytics switch (docs/product/analytics.md#turning-it-off): a small
 * dialog with the switch, what is counted, and a link to the Privacy Policy. The app has the same switch in Settings.
 */
export function AnalyticsChoice({ className, policyHref = "/privacy-policy" }: { className?: string; policyHref?: string }) {
  const t = useTranslations("site.analyticsChoice");
  const dialog = useRef<HTMLDialogElement>(null);
  const choice = useAnalyticsChoice();
  const on = choice.on && !choice.gpc;
  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>
        {t("link")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="analytics-choice-title"
        className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-[var(--site-line,var(--border))] bg-[var(--site-bg,var(--background))] p-6 text-[var(--site-text,var(--foreground))] shadow-xl backdrop:bg-black/40"
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <h2 id="analytics-choice-title" className="text-base font-semibold">
          {t("title")}
        </h2>
        <p className="mt-2 text-sm leading-6 opacity-80">{t("what")}</p>
        <label className="mt-5 flex min-h-11 cursor-pointer items-center justify-between gap-4 text-sm font-medium">
          {t("count")}
          <input
            type="checkbox"
            role="switch"
            className="size-5 accent-current"
            checked={on}
            disabled={choice.busy || choice.gpc}
            onChange={(e) => choice.set(e.target.checked)}
          />
        </label>
        <p role="status" className="mt-1 min-h-5 text-xs opacity-70">
          {choice.gpc ? t("gpc") : choice.failed ? t("failed") : on ? "" : t("offNote")}
        </p>
        <div className="mt-5 flex items-center justify-between gap-4 text-sm">
          <a href={policyHref} className="underline underline-offset-4">
            {t("policy")}
          </a>
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 rounded-full border border-current/20 px-4">
            {t("done")}
          </button>
        </div>
      </dialog>
    </>
  );
}
