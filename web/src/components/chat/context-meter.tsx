"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { formatCost, type ChatUsage } from "@/lib/chat/chat-usage";
import { contextShare } from "@/lib/chat/context-usage";

export interface ContextInfo {
  /** Tokens the chat takes now (lib/chat/context-usage.ts). */
  used: number;
  /** `used` is the server's own count, not an estimate. */
  exact: boolean;
  contextLength?: number;
  /** The model's display name. */
  model: string;
  /** Where the chat goes: "NeuralGTR servers" or the provider's name. */
  where: string;
  messages: number;
  /** Older turns are folded into a summary (lib/chat/context.ts). */
  summarized: boolean;
  /** The last reply: its length and speed. */
  lastReply?: { tokens: number; perSecond: number };
  /** Longest reply allowed (Settings → Responses or the model's own option). */
  maxReply: number;
  /** Every reply in this chat added up (docs/product/web.md#usage-and-cost). */
  chat?: ChatUsage;
  /** Spending limits set for your own keys, with what is spent against each (docs/product/web.md#spending-limits). */
  limits?: { kind: "chat" | "day"; spent: number; limit: number }[];
}

/**
 * A small ring in the composer showing how full the model's context window is; clicking it opens
 * a card with the numbers and the model's details (docs/product/web.md#context-meter). `draft` is the
 * message being typed, counted as "next message".
 */
export function ContextMeter({ info, draft }: { info: ContextInfo; draft: number }) {
  const t = useTranslations("chat.contextMeter");
  const format = useFormatter();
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
  // The chat's running total beside the ring: its cost on your own keys, else its tokens (hosted models have no price).
  const total = spent?.cost != null ? formatCost(spent.cost) : spent?.replies ? t("rows.tokensShort", { count: format.number(spent.input + spent.output, { notation: "compact" }) }) : null;
  const ring = info.contextLength ? t("rows.labelFull", { pct }) : t("rows.label");
  const label = total ? t("rows.labelWithTotal", { ring, total }) : ring;

  const rows: [string, string][] = [
    [t("rows.model"), info.model],
    [t("rows.runsOn"), info.where],
    [t("rows.messages"), format.number(info.messages)],
    [t("rows.longestReply"), t("rows.tokens", { count: info.maxReply, about: "false" })],
  ];
  if (info.lastReply)
    rows.push([t("rows.lastReply"), t("rows.lastReplyValue", { count: info.lastReply.tokens, perSecond: info.lastReply.perSecond ? Math.round(info.lastReply.perSecond) : 0 })]);
  if (draft) rows.push([t("rows.draft"), t("rows.tokens", { count: draft, about: String(!info.exact) })]);
  if (spent?.replies) {
    rows.push([t("rows.thisChat"), t("rows.thisChatValue", { input: spent.input, output: spent.output, about: String(!!spent.estimated) })]);
    if (spent.cost !== null) rows.push([t("rows.cost"), t("rows.costValue", { cost: formatCost(spent.cost), unpriced: spent.unpriced ?? 0 })]);
  }
  for (const l of info.limits ?? []) rows.push([l.kind === "chat" ? t("rows.chatLimit") : t("rows.dayLimit"), t("rows.limitValue", { spent: formatCost(l.spent), limit: formatCost(l.limit) })]);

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
