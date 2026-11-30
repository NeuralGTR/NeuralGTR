"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { useIsDark } from "@/hooks/use-is-dark";
import { chartCsv, formatValue, niceTicks, parseChart, SERIES_COLORS, valueExtent, type ChartSpec } from "@/lib/visuals/chart";
import { downloadText, fileSlug } from "@/lib/visuals/visuals";

import { toolBtn, VisualFrame } from "./visual-frame";

const W = 640;
const H = 300;

interface Tip {
  /** Anchor in viewBox units. */
  x: number;
  y: number;
  title: string;
  rows: { name: string; value: string; color: string }[];
}

/**
 * A ```chart block (lib/visuals/chart.ts) drawn as SVG: bar (grouped, stacked, horizontal), line,
 * area, pie/donut and scatter, with a legend, hover tooltips and a table view.
 */
export function ChartBlock({ source, streaming }: { source: string; streaming: boolean }) {
  const tr = useTranslations("chat.chartBlock");
  const parsed = useMemo(() => parseChart(source), [source]);
  const [table, setTable] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  if (!parsed.ok) {
    return (
      <VisualFrame label={tr("chart")} actions={<CopyButton text={source} className={toolBtn} />}>
        <div className="px-4 py-3 text-sm text-muted">{streaming ? tr("drawingChart") : parsed.error}</div>
        {!streaming && <pre className="m-0! max-h-60 overflow-auto bg-code px-4 py-3 font-mono text-xs">{source}</pre>}
      </VisualFrame>
    );
  }
  const spec = parsed.spec;
  const csv = chartCsv(spec);
  const name = fileSlug(spec.title, "chart");
  const saveSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    // Resolve the theme variables so the file looks the same outside the app.
    const cs = getComputedStyle(svg);
    let text = new XMLSerializer().serializeToString(clone);
    for (const v of ["--foreground", "--muted", "--border", "--background"]) text = text.replaceAll(`var(${v})`, cs.getPropertyValue(v).trim());
    downloadText(`${name}.svg`, text, "image/svg+xml");
  };
  return (
    <VisualFrame
      label={spec.stacked ? tr("stacked", { type: spec.type }) : spec.type}
      title={spec.title}
      actions={
        <>
          <button type="button" aria-pressed={table} onClick={() => setTable((t) => !t)} className={toolBtn}>
            {tr("table")}
          </button>
          <CopyButton text={csv} label={tr("copyCsv")} className={toolBtn} />
          <button type="button" onClick={() => downloadText(`${name}.csv`, csv, "text/csv")} className={toolBtn} title={tr("downloadCsv")}>
            {tr("csv")}
          </button>
          {!table && (
            <button type="button" onClick={saveSvg} className={toolBtn} title={tr("downloadSvg")}>
              {tr("svg")}
            </button>
          )}
        </>
      }
    >
      {table ? <ChartTable spec={spec} /> : <Chart spec={spec} svgRef={svgRef} />}
    </VisualFrame>
  );
}

function ChartTable({ spec }: { spec: ChartSpec }) {
  const head = spec.type === "scatter" ? ["Series", spec.xLabel ?? "x", spec.yLabel ?? "y"] : [spec.xLabel ?? "", ...spec.series.map((s) => s.name)];
  const rows =
    spec.type === "scatter"
      ? spec.series.flatMap((s) => (s.points ?? []).map(([x, y]) => [s.name, formatValue(x), formatValue(y, spec.unit)]))
      : spec.x.map((l, i) => [l, ...spec.series.map((s) => (s.data[i] === null ? "" : formatValue(s.data[i] as number, spec.unit)))]);
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-surface">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`border-b border-border px-3 py-1.5 font-semibold ${i ? "text-right" : "text-left"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-border last:border-0">
              {r.map((c, j) => (
                <td key={j} className={`px-3 py-1.5 ${j ? "text-right tabular-nums" : ""}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend({ items }: { items: { name: string; color: string; extra?: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-3 text-xs text-muted">
      {items.map((it, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: it.color }} />
          <span className="text-foreground">{it.name}</span>
          {it.extra && <span className="tabular-nums">{it.extra}</span>}
        </span>
      ))}
    </div>
  );
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  const left = (tip.x / W) * 100;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 min-w-28 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs shadow-[var(--shadow)]"
      style={{
        left: `${left}%`,
        top: `${(tip.y / H) * 100}%`,
        transform: `translate(${left > 60 ? "calc(-100% - 10px)" : "10px"}, -50%)`,
      }}
    >
      {tip.title && <div className="mb-1 font-medium">{tip.title}</div>}
      {tip.rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: r.color }} />
          <span className="text-muted">{r.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">{r.value}</span>
        </div>
      ))}
    </div>
  );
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

function Chart({ spec, svgRef }: { spec: ChartSpec; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const tr = useTranslations("chat.chartBlock");
  const dark = useIsDark();
  const colors = dark ? SERIES_COLORS.dark : SERIES_COLORS.light;
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState<number | null>(null);

  if (spec.type === "pie" || spec.type === "donut") return <Pie spec={spec} colors={colors} svgRef={svgRef} />;

  const horizontal = spec.type === "bar" && spec.horizontal;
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
  const ticks = niceTicks(lo, hi, horizontal ? 5 : 5);
  const [t0, t1] = [ticks[0], ticks[ticks.length - 1]];
  const vLen = horizontal ? pw : ph;
  const v = (val: number) => ((val - t0) / (t1 - t0 || 1)) * vLen;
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
  const bPos = (i: number) =>
    (horizontal ? m.top : m.left) + (point ? (n === 1 ? bLen / 2 : (i / (n - 1)) * bLen) : band * i + band / 2);
  const every = Math.max(1, Math.ceil(n / Math.floor(bLen / (horizontal ? 18 : 56))));

  const showLegend = spec.series.length > 1;
  const zero = vPos(Math.max(t0, Math.min(t1, 0)));
  const marks: ReactNode[] = [];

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
            : `M${Math.min(a, b)},${start}h${Math.max(0, lenV - gap)}v${barW}h${-Math.max(0, lenV - gap)}Z`
          : isEnd
            ? barPath(start, Math.min(a, b) + (val >= 0 ? 0 : gap), barW, lenV - gap, val >= 0 ? "top" : "bottom")
            : `M${start},${Math.min(a, b) + gap}h${barW}v${Math.max(0, lenV - gap)}h${-barW}Z`;
        marks.push(<path key={`${i}-${j}`} d={d} fill={colors[j]} opacity={active === null || active === i ? 1 : 0.45} />);
      });
    });
  } else if (point) {
    const cum = new Array(n).fill(0);
    const paths = spec.series.map((s, j) => {
      const pts = s.data.map((val, i) => {
        if (val === null) return null;
        const base = spec.stacked ? cum[i] : 0;
        if (spec.stacked) cum[i] += val;
        return { x: bPos(i), y: vPos(base + val), y0: vPos(base) };
      });
      return { s, j, pts };
    });
    // Areas first (back to front), then lines on top.
    for (const { j, pts } of spec.type === "area" ? [...paths].reverse() : []) {
      const run = pts.filter((p): p is NonNullable<typeof p> => p !== null);
      if (run.length < 2) continue;
      const top = run.map((p, k) => `${k ? "L" : "M"}${p.x},${p.y}`).join("");
      const bottom = [...run].reverse().map((p) => `L${p.x},${spec.stacked ? p.y0 : zero}`).join("");
      marks.push(<path key={`a${j}`} d={`${top}${bottom}Z`} fill={colors[j]} opacity={0.18} />);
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
      marks.push(<path key={`l${j}`} d={d} fill="none" stroke={colors[j]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />);
      const dots = n <= 24;
      pts.forEach((p, i) => {
        if (p && (dots || active === i))
          marks.push(
            <circle key={`d${j}-${i}`} cx={p.x} cy={p.y} r={active === i ? 4.5 : 3} fill={colors[j]} stroke="var(--background)" strokeWidth={2} />,
          );
      });
    }
    if (active !== null)
      marks.unshift(<line key="cross" x1={bPos(active)} x2={bPos(active)} y1={m.top} y2={m.top + ph} stroke="var(--muted)" strokeWidth={1} strokeDasharray="3 3" />);
  } else {
    spec.series.forEach((s, j) =>
      (s.points ?? []).forEach(([x, y], k) =>
        marks.push(
          <circle
            key={`${j}-${k}`}
            cx={xPos(x)}
            cy={vPos(y)}
            r={4}
            fill={colors[j]}
            fillOpacity={0.85}
            stroke="var(--background)"
            strokeWidth={1.5}
            onMouseEnter={() =>
              setTip({
                x: xPos(x),
                y: vPos(y),
                title: s.name,
                rows: [
                  { name: spec.xLabel ?? "x", value: formatValue(x), color: colors[j] },
                  { name: spec.yLabel ?? "y", value: formatValue(y, spec.unit), color: colors[j] },
                ],
              })
            }
            onMouseLeave={() => setTip(null)}
          />,
        ),
      ),
    );
  }

  /** Hover bands (bigger than the marks) for category charts. */
  const hover =
    spec.type === "scatter"
      ? null
      : spec.x.map((label, i) => {
          const step = point ? bLen / Math.max(1, n - 1) : band;
          const c = bPos(i);
          const rect = horizontal
            ? { x: m.left, y: c - band / 2, width: pw, height: band }
            : { x: c - step / 2, y: m.top, width: step, height: ph };
          const rows = spec.series
            .map((s, j) => ({ name: s.name, value: s.data[i] === null ? "–" : formatValue(s.data[i] as number, spec.unit), color: colors[j] }))
            .filter((r) => r.value !== "–");
          const peak = Math.max(...spec.series.map((s) => s.data[i] ?? -Infinity));
          return (
            <rect
              key={`h${i}`}
              {...rect}
              fill="transparent"
              onMouseEnter={() => {
                setActive(i);
                setTip({
                  x: horizontal ? vPos(Number.isFinite(peak) ? peak : 0) : c,
                  y: horizontal ? c : (vPos(Number.isFinite(peak) ? peak : 0) + m.top + ph) / 2,
                  title: label,
                  rows,
                });
              }}
              onMouseLeave={() => {
                setActive(null);
                setTip(null);
              }}
            />
          );
        });

  const valueLabel = (t: number) => formatValue(t, spec.unit);
  return (
    <div>
      {showLegend && <Legend items={spec.series.map((s, j) => ({ name: s.name, color: colors[j] }))} />}
      <div className="relative px-2 pb-2 pt-1">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          role="img"
          aria-label={spec.title ?? tr("chart2", { type: spec.type })}
          fontFamily="system-ui, sans-serif"
        >
          {/* Grid and value axis labels. */}
          {ticks.map((t) =>
            horizontal ? (
              <g key={t}>
                <line x1={vPos(t)} x2={vPos(t)} y1={m.top} y2={m.top + ph} stroke="var(--border)" strokeWidth={1} />
                <text x={vPos(t)} y={H - m.bottom + 16} textAnchor="middle" fontSize={11} fill="var(--muted)">
                  {valueLabel(t)}
                </text>
              </g>
            ) : (
              <g key={t}>
                <line x1={m.left} x2={W - m.right} y1={vPos(t)} y2={vPos(t)} stroke="var(--border)" strokeWidth={1} />
                <text x={m.left - 8} y={vPos(t) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">
                  {valueLabel(t)}
                </text>
              </g>
            ),
          )}
          {/* Zero baseline. */}
          {horizontal ? (
            <line x1={zero} x2={zero} y1={m.top} y2={m.top + ph} stroke="var(--muted)" strokeOpacity={0.6} strokeWidth={1} />
          ) : (
            <line x1={m.left} x2={W - m.right} y1={zero} y2={zero} stroke="var(--muted)" strokeOpacity={0.6} strokeWidth={1} />
          )}
          {/* Category or scatter x labels. */}
          {spec.type === "scatter"
            ? xTicks.map((t) => (
                <text key={t} x={xPos(t)} y={H - m.bottom + 16} textAnchor="middle" fontSize={11} fill="var(--muted)">
                  {formatValue(t)}
                </text>
              ))
            : spec.x.map((l, i) =>
                i % every ? null : horizontal ? (
                  <text key={i} x={m.left - 8} y={bPos(i) + 4} textAnchor="end" fontSize={11} fill="var(--muted)">
                    <title>{l}</title>
                    {short(l, 18)}
                  </text>
                ) : (
                  <text key={i} x={bPos(i)} y={H - m.bottom + 16} textAnchor="middle" fontSize={11} fill="var(--muted)">
                    <title>{l}</title>
                    {short(l)}
                  </text>
                ),
              )}
          {spec.xLabel && (
            <text x={m.left + pw / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="var(--muted)">
              {horizontal ? (spec.yLabel ?? spec.xLabel) : spec.xLabel}
            </text>
          )}
          {spec.yLabel && !horizontal && (
            <text transform={`translate(12 ${m.top + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize={11} fill="var(--muted)">
              {spec.yLabel}
            </text>
          )}
          {marks}
          {hover}
        </svg>
        <Tooltip tip={tip} />
      </div>
    </div>
  );
}

function Pie({ spec, colors, svgRef }: { spec: ChartSpec; colors: readonly string[]; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const tr = useTranslations("chat.chartBlock");
  const format = useFormatter();
  const [tip, setTip] = useState<Tip | null>(null);
  const s = spec.series[0];
  // Slices: positive values only; past 8 the smallest fold into "Other" (no generated colours).
  let slices = spec.x.map((label, i) => ({ label, value: Math.max(0, s.data[i] ?? 0) })).filter((d) => d.value > 0);
  if (slices.length > 8) {
    const sorted = [...slices].sort((a, b) => b.value - a.value);
    slices = [...sorted.slice(0, 7), { label: tr("other"), value: sorted.slice(7).reduce((t, d) => t + d.value, 0) }];
  }
  const total = slices.reduce((t, d) => t + d.value, 0) || 1;
  const [cx, cy, r] = [W / 2, H / 2, H / 2 - 16];
  const inner = spec.type === "donut" ? r * 0.58 : 0;
  // Start angle of each slice (from 12 o'clock, clockwise).
  const starts = slices.map((_, i) => -Math.PI / 2 + (slices.slice(0, i).reduce((t, d) => t + d.value, 0) / total) * Math.PI * 2);
  const pct = (v: number) => format.number(v / total, { style: "percent", maximumFractionDigits: v / total < 0.1 ? 1 : 0 });
  const arcs = slices.map((d, i) => {
    const a0 = starts[i];
    const a1 = a0 + (d.value / total) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const p = (a: number, rad: number) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const full = slices.length === 1;
    const path = full
      ? inner
        ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0M${cx - inner},${cy}a${inner},${inner} 0 1,1 ${2 * inner},0a${inner},${inner} 0 1,1 ${-2 * inner},0`
        : `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`
      : inner
        ? `M${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${inner},${inner} 0 ${large} 0 ${p(a0, inner)}Z`
        : `M${cx},${cy}L${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}Z`;
    return (
      <path
        key={i}
        d={path}
        fill={colors[i]}
        fillRule="evenodd"
        stroke="var(--background)"
        strokeWidth={2}
        onMouseEnter={() =>
          setTip({
            x: cx + r * 0.7 * Math.cos(mid),
            y: cy + r * 0.7 * Math.sin(mid),
            title: d.label,
            rows: [{ name: s.name, value: `${formatValue(d.value, spec.unit)} · ${pct(d.value)}`, color: colors[i] }],
          })
        }
        onMouseLeave={() => setTip(null)}
      />
    );
  });
  return (
    <div>
      <Legend items={slices.map((d, i) => ({ name: d.label, color: colors[i], extra: pct(d.value) }))} />
      <div className="relative px-2 pb-2 pt-1">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={spec.title ?? tr("chart2", { type: spec.type })} fontFamily="system-ui, sans-serif">
          {arcs}
          {/* The total in the hole; not for shares that already add up to 100%. */}
          {inner > 0 && spec.unit !== "%" && (
            <>
              <text x={cx} y={cy - 2} textAnchor="middle" fontSize={20} fontWeight={600} fill="var(--foreground)">
                {formatValue(total, spec.unit)}
              </text>
              <text x={cx} y={cy + 16} textAnchor="middle" fontSize={11} fill="var(--muted)">
                {short(s.name, 22)}
              </text>
            </>
          )}
        </svg>
        <Tooltip tip={tip} />
      </div>
    </div>
  );
}
