"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { percentUsed, untilText, type AllowanceMeter, type AllowanceStatus } from "@/lib/accounts/allowance";

/** The usage allowance as bars: how much of the 5-hour and weekly model time is used, and when it frees up. */
export function AllowanceMeters({ status }: { status: AllowanceStatus }) {
  const t = useTranslations("account.allowanceMeters");
  // When the page loaded the status: the reset times are read against it.
  const [now] = useState(() => Date.now());
  const rows: [string, AllowanceMeter][] = [];
  if (status.window) rows.push([t("fiveHours"), status.window]);
  if (status.week) rows.push([t("sevenDays"), status.week]);
  if (!rows.length) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map(([label, m]) => {
        const pct = percentUsed(m);
        return (
          <div key={label}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{label}</span>
              <span className="text-muted tabular-nums">{t("used", { pct })}</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-hover" role="meter" aria-label={t("used2", { label, pct })} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className={`h-full rounded-full ${pct >= 100 ? "bg-red-500" : "bg-foreground"}`} style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted">{m.resetsAt ? t("fullFreesUp", { untilText: untilText(m.resetsAt, now) }) : t("freesUpAsOlder")}</p>
          </div>
        );
      })}
    </div>
  );
}
