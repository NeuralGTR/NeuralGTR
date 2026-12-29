/**
 * A checked chart (chart.ts) as shapes on a 640 by 300 sheet: what the page draws as SVG (chart-block.tsx) and the native
 * app on its own canvas, so a chart is the same in both. Pure, so it is tested.
 */
import { formatter, translator } from "@/lib/i18n/core";

import { chartCsv, formatValue, niceTicks, valueExtent, type ChartSpec } from "./chart";
import { fileSlug } from "./visuals";

export const CHART_WIDTH = 640;
export const CHART_HEIGHT = 300;
const [W, H] = [CHART_WIDTH, CHART_HEIGHT];

/** A colour of the theme, or the one of a series by its number. */
export type Ink = "border" | "muted" | "foreground" | "background" | number;

export type ChartShape =
  | { kind: "path"; d: string; fill?: Ink; stroke?: Ink; width?: number; dashed?: boolean; opacity?: number }
  /** One line of words; `y` is its baseline. `turned`: read from the bottom up. `whole`: what was too long to write out. */
  | { kind: "words"; x: number; y: number; size: number; ink: Ink; align: "start" | "middle" | "end"; words: string; bold?: boolean; turned?: boolean; whole?: string };

export interface ChartTip {
  x: number;
  y: number;
  title: string;
  rows: { name: string; value: string; ink: number }[];
}

/** A place that says what is drawn there when the pointer is over it. `at`: the label it is for, highlighted then. */
export interface ChartArea {
  d: string;
  box: { x: number; y: number; width: number; height: number };
  at?: number;
  tip: ChartTip;
}

export interface ChartDrawing {
  legend: { name: string; ink: number; extra?: string }[];
  shapes: ChartShape[];
  areas: ChartArea[];
}

/** A bar with 4px rounded corners on its value end only (the base stays square on the axis). */
function barPath(x: number, y: number, w: number, h: number, end: "top" | "bottom" | "right" | "left"): string {
  if (w <= 0 || h <= 0) return "";
  const r = Math.min(4, (end === "top" || end === "bottom" ? w : h) / 2, end === "top" || end === "bottom" ? h : w);
  const [x2, y2] = [x + w, y + h];
  switch (end) {
    case "top":
      return `M${x},${y2}V${y + r}Q${x},${y} ${x + r},${y}H${x2 - r}Q${x2},${y} ${x2},${y + r}V${y2}Z`;
    case "bottom":
      return `M${x},${y}V${y2 - r}Q${x},${y2} ${x + r},${y2}H${x2 - r}Q${x2},${y2} ${x2},${y2 - r}V${y}Z`;
    case "right":
      return `M${x},${y}H${x2 - r}Q${x2},${y} ${x2},${y + r}V${y2 - r}Q${x2},${y2} ${x2 - r},${y2}H${x}Z`;
    case "left":
      return `M${x2},${y}H${x + r}Q${x},${y} ${x},${y + r}V${y2 - r}Q${x},${y2} ${x + r},${y2}H${x2}Z`;
  }
}

const short = (s: string, n = 14) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const boxPath = (x: number, y: number, w: number, h: number) => `M${x},${y}h${w}v${h}h${-w}Z`;
const circle = (x: number, y: number, r: number) => `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
const line = (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1}L${x2},${y2}`;

/** `active`: the label under the pointer, if any. */
export function drawChart(spec: ChartSpec, active: number | null = null): ChartDrawing {
  if (spec.type === "pie" || spec.type === "donut") return drawPie(spec);

  const horizontal = spec.type === "bar" && !!spec.horizontal;
  const longestLabel = Math.max(0, ...spec.x.map((l) => Math.min(16, l.length)));
  const m = {
    top: 14,
    right: 20,
    bottom: 30 + (spec.xLabel ? 16 : 0),
    left: horizontal ? Math.min(140, 14 + longestLabel * 6.5) : 50 + (spec.yLabel ? 14 : 0),
  };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;

  // Value axis.
  const [lo, hi] = valueExtent(spec);
  const ticks = niceTicks(lo, hi, 5);
  const [t0, t1] = [ticks[0], ticks[ticks.length - 1]];
  const v = (val: number) => ((val - t0) / (t1 - t0 || 1)) * (horizontal ? pw : ph);
  /** Value -> pixel along the value axis (y grows downward, so it is flipped for vertical). */
  const vPos = (val: number) => (horizontal ? m.left + v(val) : m.top + ph - v(val));

  // Scatter x axis.
  const xs = spec.type === "scatter" ? spec.series.flatMap((s) => (s.points ?? []).map((p) => p[0])) : [];
  const xTicks = spec.type === "scatter" ? niceTicks(Math.min(...xs), Math.max(...xs), 6) : [];
  const xPos = (val: number) => m.left + ((val - xTicks[0]) / (xTicks[xTicks.length - 1] - xTicks[0] || 1)) * pw;

  // Category axis.
  const n = spec.x.length;
  const bLen = horizontal ? ph : pw;
  const band = bLen / Math.max(1, n);
  const point = spec.type === "line" || spec.type === "area";
  /** Centre of category i along the band axis. */
  const bPos = (i: number) => (horizontal ? m.top : m.left) + (point ? (n === 1 ? bLen / 2 : (i / (n - 1)) * bLen) : band * i + band / 2);
  const every = Math.max(1, Math.ceil(n / Math.floor(bLen / (horizontal ? 18 : 56))));
  const zero = vPos(Math.max(t0, Math.min(t1, 0)));

  const shapes: ChartShape[] = [];
  const label = (x: number, y: number, words: string, align: "start" | "middle" | "end", more?: { turned?: boolean; whole?: string }) =>
    shapes.push({ kind: "words", x, y, size: 11, ink: "muted", align, words, ...more });

  // Grid and value axis labels.
  for (const t of ticks) {
    const at = vPos(t);
    shapes.push({ kind: "path", d: horizontal ? line(at, m.top, at, m.top + ph) : line(m.left, at, W - m.right, at), stroke: "border", width: 1 });
    if (horizontal) label(at, H - m.bottom + 16, formatValue(t, spec.unit), "middle");
    else label(m.left - 8, at + 4, formatValue(t, spec.unit), "end");
  }
  // Zero baseline.
  shapes.push({ kind: "path", d: horizontal ? line(zero, m.top, zero, m.top + ph) : line(m.left, zero, W - m.right, zero), stroke: "muted", width: 1, opacity: 0.6 });
  // Category or scatter x labels.
  if (spec.type === "scatter") for (const t of xTicks) label(xPos(t), H - m.bottom + 16, formatValue(t), "middle");
  else
    spec.x.forEach((l, i) => {
      if (i % every) return;
      if (horizontal) label(m.left - 8, bPos(i) + 4, short(l, 18), "end", { whole: l });
      else label(bPos(i), H - m.bottom + 16, short(l), "middle", { whole: l });
    });
  if (spec.xLabel) label(m.left + pw / 2, H - 4, horizontal ? (spec.yLabel ?? spec.xLabel) : spec.xLabel, "middle");
  if (spec.yLabel && !horizontal) label(12, m.top + ph / 2, spec.yLabel, "middle", { turned: true });

  const areas: ChartArea[] = [];
  if (spec.type === "bar") {
    const groups = spec.stacked ? 1 : spec.series.length;
    const groupW = Math.min(band * 0.78, groups * 48);
    const barW = Math.max(1, (groupW - 2 * (groups - 1)) / groups);
    spec.x.forEach((_, i) => {
      let pos = 0;
      let neg = 0;
      spec.series.forEach((s, j) => {
        const val = s.data[i];
        if (val === null) return;
        let a: number;
        let b: number;
        if (spec.stacked) {
          const base = val >= 0 ? pos : neg;
          [a, b] = [vPos(base), vPos(base + val)];
          if (val >= 0) pos += val;
          else neg += val;
        } else [a, b] = [zero, vPos(val)];
        const start = bPos(i) - groupW / 2 + (spec.stacked ? 0 : j * (barW + 2));
        const lenV = Math.abs(b - a);
        // Stacked segments get a 2px surface gap; only the outermost rounds.
        const gap = spec.stacked && lenV > 3 ? 2 : 0;
        const isEnd = !spec.stacked || spec.series.slice(j + 1).every((t) => (t.data[i] ?? 0) === 0 || Math.sign(t.data[i] ?? 0) !== Math.sign(val));
        const d = horizontal
          ? isEnd
            ? barPath(Math.min(a, b), start, lenV - gap, barW, val >= 0 ? "right" : "left")
            : boxPath(Math.min(a, b), start, Math.max(0, lenV - gap), barW)
          : isEnd
            ? barPath(start, Math.min(a, b) + (val >= 0 ? 0 : gap), barW, lenV - gap, val >= 0 ? "top" : "bottom")
            : boxPath(start, Math.min(a, b) + gap, barW, Math.max(0, lenV - gap));
        if (d) shapes.push({ kind: "path", d, fill: j, opacity: active === null || active === i ? 1 : 0.45 });
      });
    });
  } else if (point) {
    if (active !== null) shapes.push({ kind: "path", d: line(bPos(active), m.top, bPos(active), m.top + ph), stroke: "muted", width: 1, dashed: true });
    const cum = new Array<number>(n).fill(0);
    const paths = spec.series.map((s, j) => {
      const pts = s.data.map((val, i) => {
        if (val === null) return null;
        const base = spec.stacked ? cum[i] : 0;
        if (spec.stacked) cum[i] += val;
        return { x: bPos(i), y: vPos(base + val), y0: vPos(base) };
      });
      return { j, pts };
    });
    // Areas first (back to front), then lines on top.
    for (const { j, pts } of spec.type === "area" ? [...paths].reverse() : []) {
      const run = pts.filter((p) => p !== null);
      if (run.length < 2) continue;
      const top = run.map((p, k) => `${k ? "L" : "M"}${p.x},${p.y}`).join("");
      const bottom = [...run].reverse().map((p) => `L${p.x},${spec.stacked ? p.y0 : zero}`).join("");
      shapes.push({ kind: "path", d: `${top}${bottom}Z`, fill: j, opacity: 0.18 });
    }
    for (const { j, pts } of paths) {
      let d = "";
      let pen = false;
      for (const p of pts) {
        if (!p) pen = false;
        else {
          d += `${pen ? "L" : "M"}${p.x},${p.y}`;
          pen = true;
        }
      }
      shapes.push({ kind: "path", d, stroke: j, width: 2 });
      const dots = n <= 24;
      pts.forEach((p, i) => {
        if (p && (dots || active === i)) shapes.push({ kind: "path", d: circle(p.x, p.y, active === i ? 4.5 : 3), fill: j, stroke: "background", width: 2 });
      });
    }
  } else
    spec.series.forEach((s, j) =>
      (s.points ?? []).forEach(([x, y]) => {
        const [cx, cy] = [xPos(x), vPos(y)];
        const d = circle(cx, cy, 4);
        shapes.push({ kind: "path", d, fill: j, opacity: 0.85 }, { kind: "path", d, stroke: "background", width: 1.5 });
        const rows = [
          { name: spec.xLabel ?? "x", value: formatValue(x), ink: j },
          { name: spec.yLabel ?? "y", value: formatValue(y, spec.unit), ink: j },
        ];
        areas.push({ d, box: { x: cx - 4, y: cy - 4, width: 8, height: 8 }, tip: { x: cx, y: cy, title: s.name, rows } });
      }),
    );

  // Hover bands (bigger than the marks) for category charts.
  if (spec.type !== "scatter")
    spec.x.forEach((title, i) => {
      const step = point ? bLen / Math.max(1, n - 1) : band;
      const c = bPos(i);
      const box = horizontal ? { x: m.left, y: c - band / 2, width: pw, height: band } : { x: c - step / 2, y: m.top, width: step, height: ph };
      const rows = spec.series.flatMap((s, j) => {
        const val = s.data[i];
        return val === null ? [] : [{ name: s.name, value: formatValue(val, spec.unit), ink: j }];
      });
      const most = Math.max(...spec.series.map((s) => s.data[i] ?? -Infinity));
      const peak = vPos(Number.isFinite(most) ? most : 0);
      areas.push({
        d: boxPath(box.x, box.y, box.width, box.height),
        box,
        at: i,
        tip: { x: horizontal ? peak : c, y: horizontal ? c : (peak + m.top + ph) / 2, title, rows },
      });
    });

  return { legend: spec.series.length > 1 ? spec.series.map((s, j) => ({ name: s.name, ink: j })) : [], shapes, areas };
}

function drawPie(spec: ChartSpec): ChartDrawing {
  const tr = translator("chat");
  const s = spec.series[0];
  // Slices: positive values only; past 8 the smallest fold into "Other" (no generated colours).
  let slices = spec.x.map((label, i) => ({ label, value: Math.max(0, s.data[i] ?? 0) })).filter((d) => d.value > 0);
  if (slices.length > 8) {
    const sorted = [...slices].sort((a, b) => b.value - a.value);
    slices = [...sorted.slice(0, 7), { label: tr("chartBlock.other"), value: sorted.slice(7).reduce((t, d) => t + d.value, 0) }];
  }
  const total = slices.reduce((t, d) => t + d.value, 0) || 1;
  const [cx, cy, r] = [W / 2, H / 2, H / 2 - 16];
  const inner = spec.type === "donut" ? r * 0.58 : 0;
  const pct = (v: number) => formatter().number(v / total, { style: "percent", maximumFractionDigits: v / total < 0.1 ? 1 : 0 });
  const p = (a: number, rad: number) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
  const shapes: ChartShape[] = [];
  const areas: ChartArea[] = [];
  // From 12 o'clock, clockwise.
  let a1 = -Math.PI / 2;
  slices.forEach((d, i) => {
    const a0 = a1;
    a1 += (d.value / total) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const path =
      slices.length === 1
        ? // The hole goes round the other way, so it stays empty.
          `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z${inner ? `M${cx - inner},${cy}a${inner},${inner} 0 1,1 ${2 * inner},0a${inner},${inner} 0 1,1 ${-2 * inner},0Z` : ""}`
        : inner
          ? `M${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${inner},${inner} 0 ${large} 0 ${p(a0, inner)}Z`
          : `M${cx},${cy}L${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}Z`;
    shapes.push({ kind: "path", d: path, fill: i, stroke: "background", width: 2 });
    const [x, y] = [cx + r * 0.7 * Math.cos(mid), cy + r * 0.7 * Math.sin(mid)];
    const rows = [{ name: s.name, value: `${formatValue(d.value, spec.unit)} · ${pct(d.value)}`, ink: i }];
    areas.push({ d: path, box: { x: x - 12, y: y - 12, width: 24, height: 24 }, tip: { x, y, title: d.label, rows } });
  });
  // The total in the hole; not for shares that already add up to 100%.
  if (inner > 0 && spec.unit !== "%")
    shapes.push(
      { kind: "words", x: cx, y: cy - 2, size: 20, ink: "foreground", align: "middle", words: formatValue(total, spec.unit), bold: true },
      { kind: "words", x: cx, y: cy + 16, size: 11, ink: "muted", align: "middle", words: short(s.name, 22) },
    );
  return { legend: slices.map((d, i) => ({ name: d.label, ink: i, extra: pct(d.value) })), shapes, areas };
}

/** The chart's numbers as they are shown in its table view. */
export function chartTable(spec: ChartSpec): { head: string[]; rows: string[][] } {
  if (spec.type === "scatter")
    return {
      head: ["Series", spec.xLabel ?? "x", spec.yLabel ?? "y"],
      rows: spec.series.flatMap((s) => (s.points ?? []).map(([x, y]) => [s.name, formatValue(x), formatValue(y, spec.unit)])),
    };
  const cell = (v: number | null) => (v === null ? "" : formatValue(v, spec.unit));
  return { head: [spec.xLabel ?? "", ...spec.series.map((s) => s.name)], rows: spec.x.map((l, i) => [l, ...spec.series.map((s) => cell(s.data[i]))]) };
}

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The chart as an SVG file. Its colours are the names `ink` gives them. */
export function chartSvg(drawing: ChartDrawing, ink: (i: Ink) => string): string {
  const shape = (s: ChartShape) => {
    if (s.kind === "words") {
      const place = s.turned ? `transform="translate(${s.x} ${s.y}) rotate(-90)"` : `x="${s.x}" y="${s.y}"`;
      return `<text ${place} text-anchor="${s.align}" font-size="${s.size}"${s.bold ? ' font-weight="600"' : ""} fill="${ink(s.ink)}">${escapeXml(s.words)}</text>`;
    }
    const stroke = s.stroke === undefined ? "" : ` stroke="${ink(s.stroke)}" stroke-width="${s.width ?? 1}" stroke-linejoin="round" stroke-linecap="round"${s.dashed ? ' stroke-dasharray="3 3"' : ""}`;
    return `<path d="${s.d}" fill="${s.fill === undefined ? "none" : ink(s.fill)}"${stroke}${s.opacity === undefined ? "" : ` opacity="${s.opacity}"`}/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="system-ui, sans-serif">${drawing.shapes.map(shape).join("")}</svg>`;
}

/** What a client that draws charts itself is given (the native app, docs/product/desktop-core.md#visual-answers). */
export const chartToDraw = (spec: ChartSpec) => {
  const tr = translator("chat");
  const drawing = drawChart(spec);
  return {
    label: spec.stacked ? tr("chartBlock.stacked", { type: spec.type }) : spec.type,
    title: spec.title ?? null,
    says: spec.title ?? tr("chartBlock.chart2", { type: spec.type }),
    across: !(spec.type === "bar" && spec.horizontal),
    file: fileSlug(spec.title, "chart"),
    csv: chartCsv(spec),
    table: chartTable(spec),
    /** With `var(--muted)` or `var(--series-0)` where a colour goes. */
    svg: chartSvg(drawing, (i) => (typeof i === "number" ? `var(--series-${i})` : `var(--${i})`)),
    ...drawing,
  };
};
export type ChartToDraw = ReturnType<typeof chartToDraw>;
