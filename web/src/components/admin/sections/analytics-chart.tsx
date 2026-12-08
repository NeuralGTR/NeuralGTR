"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useMemo, useRef, useState, type PointerEvent } from "react";

import type { Bucket } from "@/lib/analytics/report";

export interface Point {
  /** Wall time in the console's time zone, `YYYY-MM-DDTHH:MM:SS`. */
  at: string;
  value: number;
}

const W = 720;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 44 };

/** A wall time from the report as a Date to format in UTC (the report already counted it in the console's zone). */
export const wallDate = (at: string) => new Date(`${at}Z`);

/** A round top for the y axis: 1, 2 or 5 times a power of ten, at least the largest value. */
function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].map((m) => m * p).find((m) => m >= v) ?? 10 * p);
}

/**
 * One measure over time (docs/product/analytics.md#the-console): a 2px line over a light area, a recessive grid with
 * four steps, and a crosshair that snaps to the nearest bucket and shows its value. One series, so the title names it
 * and there is no legend. `table` shows the same numbers as a table instead.
 */
export function TimeChart({ points, bucket, label, table }: { points: Point[]; bucket: Bucket; label: string; table: boolean }) {
  const t = useTranslations("admin.analytics");
  const format = useFormatter();
  const gradient = useId();
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const when = (at: string, long = false) =>
    format.dateTime(
      wallDate(at),
      bucket === "hour"
        ? { timeZone: "UTC", hour: "numeric", ...(long ? { weekday: "short", day: "numeric", month: "short" } : {}) }
        : bucket === "month"
          ? { timeZone: "UTC", month: "short", year: "numeric" }
          : { timeZone: "UTC", day: "numeric", month: "short", ...(long && bucket === "week" ? { year: "numeric" } : {}) },
    );

  const geometry = useMemo(() => {
    const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
    const innerW = W - PAD.left - PAD.right;
    const innerH = H - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
    const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
    const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
    const area = points.length ? `${line}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` : "";
    return { max, x, y, line, area };
  }, [points]);

  if (table) {
    return (
      <div className="max-h-72 overflow-y-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">{label}</caption>
          <thead className="sticky top-0 bg-background text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-normal">{t("when")}</th>
              <th className="px-3 py-2 text-right font-normal">{label}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.at} className="border-t border-border">
                <td className="px-3 py-1.5">{when(p.at, true)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{format.number(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const { max, x, y, line, area } = geometry;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  // At most about six dates under the axis, evenly spaced.
  const every = Math.max(1, Math.ceil(points.length / 6));
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !points.length) return;
    const px = ((e.clientX - box.left) / box.width) * W;
    const f = (px - PAD.left) / (W - PAD.left - PAD.right);
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(f * (points.length - 1)))));
  };
  const h = hover !== null ? points[hover] : null;

  return (
    <div className="relative">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="h-56 w-full touch-pan-y select-none"
        role="img"
        aria-label={label}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.14" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={v === 0 ? 1 : 0.6} />
            <text x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end" className="fill-[var(--muted)] text-[11px] tabular-nums">
              {format.number(v, { notation: "compact" })}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % every === 0 ? (
            <text key={p.at} x={x(i)} y={H - 6} textAnchor="middle" className="fill-[var(--muted)] text-[11px]">
              {when(p.at)}
            </text>
          ) : null,
        )}
        <path d={area} fill={`url(#${gradient})`} className="text-foreground" />
        <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="text-foreground" />
        {h && hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--muted)" strokeWidth={1} strokeDasharray="3 3" />
            <circle cx={x(hover)} cy={y(h.value)} r={4.5} fill="var(--foreground)" stroke="var(--background)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {h && hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-1 rounded-lg border border-border bg-background px-3 py-2 text-xs shadow-[var(--shadow)]"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${x(hover) > W / 2 ? "calc(-100% - 12px)" : "12px"})` }}
        >
          <p className="text-base font-semibold tabular-nums">{format.number(h.value)}</p>
          <p className="text-muted">
            {label} · {when(h.at, true)}
          </p>
        </div>
      )}
    </div>
  );
}
