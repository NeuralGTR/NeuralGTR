/**
 * Charts GTR writes as a fenced ```chart block of JSON (docs/product/web.md#visual-answers):
 *
 *   {"type": "bar", "title": "Revenue", "x": ["2023", "2024"],
 *    "series": [{"name": "EU", "data": [4.1, 5.3]}], "unit": "$B"}
 *
 * This module parses and checks that spec and does the math (scales, ticks, number
 * format). It is pure, so it is tested; chart-block.tsx draws the SVG.
 */
import { translator } from "@/lib/i18n/core";

export type ChartType = "bar" | "line" | "area" | "pie" | "donut" | "scatter";

export const CHART_TYPES: readonly ChartType[] = ["bar", "line", "area", "pie", "donut", "scatter"];

export interface ChartSeries {
  name: string;
  /** One value per x label; null is a gap. */
  data: (number | null)[];
  /** Scatter only: [x, y] points. */
  points?: [number, number][];
}

export interface ChartSpec {
  type: ChartType;
  title?: string;
  /** Category labels (bar, line, area, pie) in order. */
  x: string[];
  series: ChartSeries[];
  /** Shown after values, e.g. "%", "ms", "$B". */
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  stacked?: boolean;
  horizontal?: boolean;
}

/** At most this many series; more are not readable (fold the rest into "Other"). */
export const MAX_SERIES = 8;
export const MAX_POINTS = 500;

/** Categorical palette (validated for colour-blind separation), light and dark steps. */
export const SERIES_COLORS = {
  light: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"],
  dark: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#0ca30c", "#9085e9", "#e66767"],
} as const;

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.replace(/[,_\s]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const str = (v: unknown, max = 120): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : undefined;

export type ParseResult = { ok: true; spec: ChartSpec } | { ok: false; error: string };

/**
 * Reads a chart block. Lenient about what models tend to write (`labels` for `x`, `values`
 * for `data`, a single `data` array without `series`, numbers as strings), strict about
 * what would draw a wrong chart (unknown type, no numbers).
 */
export function parseChart(source: string): ParseResult {
  const t = translator("chat");
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return { ok: false, error: t("chartBlock.errors.badJson") };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: t("chartBlock.errors.notObject") };
  const o = raw as Record<string, unknown>;
  const type = String(o.type ?? "bar").toLowerCase() as ChartType;
  if (!CHART_TYPES.includes(type)) return { ok: false, error: t("chartBlock.errors.unknownType", { type: String(o.type) }) };

  const labels = (Array.isArray(o.x) ? o.x : Array.isArray(o.labels) ? o.labels : Array.isArray(o.categories) ? o.categories : [])
    .slice(0, MAX_POINTS)
    .map((v) => str(v, 60) ?? "");

  let rawSeries: unknown[] = Array.isArray(o.series) ? o.series : [];
  if (!rawSeries.length && (Array.isArray(o.data) || Array.isArray(o.values)))
    rawSeries = [{ name: str(o.title) ?? "Value", data: o.data ?? o.values }];

  const series: ChartSeries[] = [];
  for (const [i, s] of rawSeries.slice(0, MAX_SERIES).entries()) {
    const so = (Array.isArray(s) ? { data: s } : s) as Record<string, unknown> | null;
    if (!so || typeof so !== "object") continue;
    const values = Array.isArray(so.data) ? so.data : Array.isArray(so.values) ? so.values : [];
    const name = str(so.name ?? so.label, 60) ?? `Series ${i + 1}`;
    if (type === "scatter") {
      const points = values
        .slice(0, MAX_POINTS)
        .map((p): [number, number] | null => {
          if (Array.isArray(p)) {
            const [x, y] = [num(p[0]), num(p[1])];
            return x === null || y === null ? null : [x, y];
          }
          if (p && typeof p === "object") {
            const q = p as Record<string, unknown>;
            const [x, y] = [num(q.x), num(q.y)];
            return x === null || y === null ? null : [x, y];
          }
          return null;
        })
        .filter((p): p is [number, number] => p !== null);
      if (points.length) series.push({ name, data: [], points });
    } else {
      const data = values.slice(0, MAX_POINTS).map(num);
      if (data.some((v) => v !== null)) series.push({ name, data });
    }
  }
  if (!series.length) return { ok: false, error: t("chartBlock.errors.noNumbers") };

  const longest = Math.max(...series.map((s) => s.data.length));
  const x = type === "scatter" ? [] : Array.from({ length: longest }, (_, i) => labels[i] ?? String(i + 1));
  if (type !== "scatter") for (const s of series) while (s.data.length < x.length) s.data.push(null);

  return {
    ok: true,
    spec: {
      type,
      title: str(o.title),
      x,
      // A pie shows one series (the first): slices are its values.
      series: type === "pie" || type === "donut" ? series.slice(0, 1) : series,
      unit: str(o.unit, 12),
      xLabel: str(o.xLabel ?? o.x_label, 60),
      yLabel: str(o.yLabel ?? o.y_label, 60),
      stacked: o.stacked === true,
      horizontal: o.horizontal === true,
    },
  };
}

/** "Nice" axis ticks covering [min, max]: steps of 1, 2 or 5 times a power of ten. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    if (min === 0) return [0, 1];
    [min, max] = min > 0 ? [0, min] : [min, 0];
  }
  const raw = (max - min) / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const start = Math.floor(min / step + 1e-9) * step;
  const ticks: number[] = [];
  for (let t = start; t <= max + step * 1e-9 || ticks.length < 2; t += step) ticks.push(Number(t.toFixed(10)));
  if (ticks[ticks.length - 1] < max) ticks.push(Number((start + ticks.length * step).toFixed(10)));
  return ticks;
}

/** Value range the y-axis must show: stacked sums, and always including zero for bars and areas. */
export function valueExtent(spec: ChartSpec): [number, number] {
  const vals: number[] = [];
  if (spec.type === "scatter") for (const s of spec.series) for (const [, y] of s.points ?? []) vals.push(y);
  else if (spec.stacked && (spec.type === "bar" || spec.type === "area"))
    spec.x.forEach((_, i) => {
      let pos = 0;
      let neg = 0;
      for (const s of spec.series) {
        const v = s.data[i] ?? 0;
        if (v >= 0) pos += v;
        else neg += v;
      }
      vals.push(pos, neg);
    });
  else for (const s of spec.series) for (const v of s.data) if (v !== null) vals.push(v);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (spec.type === "bar" || spec.type === "area") {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  return [lo, hi];
}

/** Compact number for axes and tooltips: 1,234 / 12.5K / 3.4M / 0.042. */
export function formatValue(v: number, unit?: string): string {
  const a = Math.abs(v);
  let s: string;
  if (a >= 1e12) s = `${trim(v / 1e12)}T`;
  else if (a >= 1e9) s = `${trim(v / 1e9)}B`;
  else if (a >= 1e6) s = `${trim(v / 1e6)}M`;
  else if (a >= 1e4) s = `${trim(v / 1e3)}K`;
  else if (a >= 100 || Number.isInteger(v)) s = Math.round(v).toLocaleString("en-US");
  else s = String(Number(v.toPrecision(3)));
  if (!unit) return s;
  if (unit === "$" || unit === "€" || unit === "£") return v < 0 ? `-${unit}${s.slice(1)}` : `${unit}${s}`;
  return unit === "%" ? `${s}%` : `${s} ${unit}`;
}

const trim = (n: number) => String(Number(n.toFixed(n >= 100 || n <= -100 ? 0 : 1)));

/** The chart as CSV (the "table view" and Download). */
export function chartCsv(spec: ChartSpec): string {
  if (spec.type === "scatter")
    return ["series,x,y", ...spec.series.flatMap((s) => (s.points ?? []).map(([x, y]) => [s.name, x, y].map(csvCell).join(",")))].join("\n");
  return [
    ["", ...spec.series.map((s) => s.name)].map(csvCell).join(","),
    ...spec.x.map((label, i) => [label, ...spec.series.map((s) => s.data[i] ?? "")].map(csvCell).join(",")),
  ].join("\n");
}

/** One CSV field, quoted when it has a comma, quote or newline. */
export function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
