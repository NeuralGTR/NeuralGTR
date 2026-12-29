"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import type { Bucket } from "@/lib/analytics/report";

export interface Series {
  label: string;
  /** A CSS colour. */
  color: string;
}

export interface Point {
  /** Wall time in the console's time zone, `YYYY-MM-DDTHH:MM:SS`. */
  at: string;
  /** One value per series, stacked from the bottom. */
  values: number[];
}

/** A round top for the y axis whose half is round too, at least the largest value. */
export function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 6, 8, 10].map((m) => m * p).find((top) => top >= v && top % 2 === 0) ?? 10 * p;
}

/**
 * Counts over time as columns (docs/product/admin.md#look): one column per hour, day, week or month, stacked when
 * there is more than one series. Pointing at a column (or tapping it) shows its numbers; the same numbers are one
 * click away as a table. The legend belongs to the caller, beside the totals it explains.
 */
export function ColumnChart({ points, series, bucket, label }: { points: Point[]; series: Series[]; bucket: Bucket; label: string }) {
  const t = useTranslations("admin.chart");
  const format = useFormatter();
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  // The report already counted in the console's zone, so its wall times are formatted as they are.
  const when = (wall: string, long = false) =>
    format.dateTime(
      new Date(`${wall}Z`),
      bucket === "hour"
        ? { timeZone: "UTC", hour: "numeric", ...(long ? { weekday: "short", day: "numeric", month: "short" } : {}) }
        : bucket === "month"
          ? { timeZone: "UTC", month: "short", ...(long ? { year: "numeric" } : {}) }
          : { timeZone: "UTC", day: "numeric", month: "short", ...(long && bucket === "day" ? { weekday: "short" } : {}) },
    );
  const sum = (p: Point) => p.values.reduce((a, b) => a + b, 0);
  const max = niceMax(Math.max(0, ...points.map(sum)));
  // At most about six dates under the axis, evenly spaced.
  const every = Math.max(1, Math.ceil(points.length / 6));
  const shown = at !== null ? points[at] : undefined;

  return (
    <figure aria-label={label}>
      {table ? (
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{label}</caption>
            <thead className="sticky top-0 bg-background text-muted">
              <tr>
                <th className="py-1.5 pr-3 text-left font-normal">{t("when")}</th>
                {series.map((s) => (
                  <th key={s.label} className="py-1.5 pl-3 text-right font-normal">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {points.map((p) => (
                <tr key={p.at}>
                  <td className="py-1.5 pr-3">{when(p.at, true)}</td>
                  {p.values.map((v, i) => (
                    <td key={series[i].label} className="py-1.5 pl-3 text-right tabular-nums">
                      {format.number(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex" onPointerLeave={() => setAt(null)}>
          <div className="relative h-52 min-w-0 flex-1">
            {[0, 0.5, 1].map((f) => (
              <div key={f} aria-hidden className="absolute inset-x-0 border-t border-border" style={{ bottom: `${f * 100}%` }} />
            ))}
            <div className="absolute inset-0 flex" role="img" aria-label={label}>
              {points.map((p, i) => (
                <div
                  key={p.at}
                  onPointerEnter={() => setAt(i)}
                  onPointerDown={() => setAt(i)}
                  className={`flex h-full min-w-0 flex-1 flex-col-reverse items-center gap-[2px] transition-opacity ${at !== null && at !== i ? "opacity-45" : ""}`}
                >
                  {p.values.map((v, j) =>
                    v ? (
                      <div
                        key={series[j].label}
                        className={`w-[76%] max-w-6 shrink-0 ${p.values.slice(j + 1).some(Boolean) ? "" : "rounded-t-[4px]"}`}
                        style={{ height: `max(2px, calc(${(v / max) * 100}% - 1px))`, background: series[j].color }}
                      />
                    ) : null,
                  )}
                </div>
              ))}
            </div>
            {shown && at !== null && (
              <div
                role="status"
                className="pointer-events-none absolute top-0 z-10 min-w-36 rounded-lg bg-background px-3 py-2 text-sm whitespace-nowrap shadow-[var(--shadow)]"
                style={{ left: `${((at + 0.5) / points.length) * 100}%`, transform: `translateX(${at > points.length / 2 ? "calc(-100% - 16px)" : "16px"})` }}
              >
                <p className="text-muted">{when(shown.at, true)}</p>
                {shown.values.map((v, j) => (
                  <p key={series[j].label} className="flex items-center gap-2">
                    <Dot color={series[j].color} />
                    {series[j].label}
                    <span className="ml-auto pl-4 font-medium tabular-nums">{format.number(v)}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
          <div aria-hidden className="relative w-10 shrink-0 text-right text-xs text-muted tabular-nums">
            {[0, 0.5, 1].map((f) => (
              <span key={f} className="absolute right-0 translate-y-1/2" style={{ bottom: `${f * 100}%` }}>
                {format.number(max * f, { notation: "compact" })}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="mt-2 flex items-start">
        {!table && (
          <div aria-hidden className="relative mr-10 h-5 min-w-0 flex-1 text-xs text-muted">
            {points.map((p, i) =>
              i % every === 0 ? (
                <span key={p.at} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${((i + 0.5) / points.length) * 100}%` }}>
                  {when(p.at)}
                </span>
              ) : null,
            )}
          </div>
        )}
      </div>
      <button type="button" onClick={() => setTable((v) => !v)} className="mt-1 min-h-9 text-sm text-muted underline-offset-4 hover:text-foreground hover:underline max-sm:min-h-11">
        {table ? t("showChart") : t("showTable")}
      </button>
    </figure>
  );
}

/** The colour key beside a name: a series is never told apart by colour alone. */
export const Dot = ({ color }: { color: string }) => <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />;
