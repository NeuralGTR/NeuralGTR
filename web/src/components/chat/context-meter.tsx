"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { chatTotal, contextRows, type ContextInfo } from "@/lib/chat/context-info";
import { contextShare } from "@/lib/chat/context-usage";

/**
 * A small ring in the composer showing how full the model's context window is; clicking it opens
 * a card with the numbers and the model's details (docs/product/web.md#context-meter). `draft` is the
 * message being typed, counted as "next message".
 */
export function ContextMeter({ info, draft }: { info: ContextInfo; draft: number }) {
  const t = useTranslations("chat.contextMeter");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const used = info.used + draft;
  const share = contextShare(used, info.contextLength);
  const pct = Math.round(Math.min(share, 1) * 100);
  const tone = share >= 0.9 ? "text-danger" : share >= 0.7 ? "text-foreground" : "text-muted";
  const r = 7;
  const c = 2 * Math.PI * r;
  const spent = info.chat;
  const total = chatTotal(spent);
  const ring = info.contextLength ? t("rows.labelFull", { pct }) : t("rows.label");
  const label = total ? t("rows.labelWithTotal", { ring, total }) : ring;

  const rows = contextRows(info, draft);

  return (
    <div ref={ref} className="shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
        className={`flex h-9 min-w-8 items-center justify-center gap-1.5 rounded-full transition-colors @max-md:h-10 @max-md:min-w-9 hover:bg-hover ${total ? "px-2" : ""} ${tone}`}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="-rotate-90">
          <circle cx="9" cy="9" r={r} fill="none" stroke="var(--border)" strokeWidth="2.25" />
          <circle
            cx="9"
            cy="9"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - Math.max(Math.min(share, 1), used ? 0.04 : 0))}
            className="transition-[stroke-dashoffset] duration-500"
          />
        </svg>
        {total && (
          <span key={total} className={`animate-fade-up text-xs text-muted tabular-nums ${spent?.cost == null ? "@max-md:hidden" : ""}`}>
            {total}
          </span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t("contextAndModelDetails")}
          className="animate-fade-up absolute right-2 bottom-full z-30 mb-1.5 w-[min(19rem,calc(100%-1rem))] rounded-2xl border border-border bg-background p-4 shadow-pop"
        >
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-medium">{t("contextWindow")}</p>
            {info.contextLength ? <p className={`text-sm tabular-nums ${tone}`}>{pct}%</p> : null}
          </div>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            {info.contextLength
              ? t("ofTokens", { about: String(!info.exact), used, total: info.contextLength })
              : t("tokensThisModelDoesn", { about: String(!info.exact), used })}
          </p>
          {info.contextLength ? (
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface">
              <div
                className={`h-full rounded-full transition-[width] duration-500 ${share >= 0.9 ? "bg-danger" : "bg-foreground"}`}
                style={{ width: `${Math.max(pct, used ? 2 : 0)}%` }}
              />
            </div>
          ) : null}
          <dl className="mt-3.5 flex flex-col gap-1.5 border-t border-border pt-3 text-xs">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-muted">{k}</dt>
                <dd className="min-w-0 truncate text-right" title={v}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
          {spent?.replies ? (
            <p className="mt-3 text-[11px] leading-4 text-muted">
              {spent.cost !== null
                ? t("costIsForYour")
                : t("tokensOfThisChat")}
            </p>
          ) : null}
          {info.summarized ? (
            <p className="mt-3 text-[11px] leading-4 text-muted">
              {t("thisChatOutgrewThe")}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
