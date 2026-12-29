"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { useIsDark } from "@/hooks/use-is-dark";
import { chartCsv, parseChart, SERIES_COLORS, type ChartSpec } from "@/lib/visuals/chart";
import { CHART_HEIGHT, CHART_WIDTH, chartSvg, chartTable, drawChart, type ChartTip, type Ink } from "@/lib/visuals/chart-drawing";
import { downloadText, fileSlug } from "@/lib/visuals/visuals";

import { toolBtn, VisualFrame } from "./visual-frame";

const inks = (dark: boolean) => (i: Ink) => (typeof i === "number" ? SERIES_COLORS[dark ? "dark" : "light"][i] : `var(--${i})`);

/**
 * A ```chart block (lib/visuals/chart.ts) drawn as SVG: bar (grouped, stacked, horizontal), line,
 * area, pie/donut and scatter, with a legend, hover tooltips and a table view.
 */
export function ChartBlock({ source, streaming }: { source: string; streaming: boolean }) {
  const tr = useTranslations("chat.chartBlock");
  const parsed = useMemo(() => parseChart(source), [source]);
  const [table, setTable] = useState(false);
  const dark = useIsDark();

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
    // The theme's own colours, so the file looks the same outside the app.
    const cs = getComputedStyle(document.documentElement);
    const text = chartSvg(drawChart(spec), (i) => (typeof i === "number" ? inks(dark)(i) : cs.getPropertyValue(`--${i}`).trim()));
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
      {table ? <ChartTable spec={spec} /> : <Chart spec={spec} />}
    </VisualFrame>
  );
}

function ChartTable({ spec }: { spec: ChartSpec }) {
  const { head, rows } = chartTable(spec);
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

function Tooltip({ tip, ink }: { tip: ChartTip | null; ink: (i: Ink) => string }) {
  if (!tip) return null;
  const left = (tip.x / CHART_WIDTH) * 100;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 min-w-28 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs shadow-[var(--shadow)]"
      style={{
        left: `${left}%`,
        top: `${(tip.y / CHART_HEIGHT) * 100}%`,
        transform: `translate(${left > 60 ? "calc(-100% - 10px)" : "10px"}, -50%)`,
      }}
    >
      {tip.title && <div className="mb-1 font-medium">{tip.title}</div>}
      {tip.rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: ink(r.ink) }} />
          <span className="text-muted">{r.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function Chart({ spec }: { spec: ChartSpec }) {
  const tr = useTranslations("chat.chartBlock");
  const dark = useIsDark();
  const ink = inks(dark);
  const [over, setOver] = useState<number | null>(null);
  const areas = useMemo(() => drawChart(spec).areas, [spec]);
  const here = over === null ? null : (areas[over] ?? null);
  const active = here?.at ?? null;
  const { legend, shapes } = useMemo(() => drawChart(spec, active), [spec, active]);
  return (
    <div>
      {legend.length > 0 && <Legend items={legend.map((l) => ({ ...l, color: ink(l.ink) }))} />}
      <div className="relative px-2 pb-2 pt-1">
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="block h-auto w-full"
          role="img"
          aria-label={spec.title ?? tr("chart2", { type: spec.type })}
          fontFamily="system-ui, sans-serif"
        >
          {shapes.map((s, i) =>
            s.kind === "words" ? (
              <text
                key={i}
                {...(s.turned ? { transform: `translate(${s.x} ${s.y}) rotate(-90)` } : { x: s.x, y: s.y })}
                textAnchor={s.align}
                fontSize={s.size}
                fontWeight={s.bold ? 600 : undefined}
                fill={ink(s.ink)}
              >
                {s.whole && <title>{s.whole}</title>}
                {s.words}
              </text>
            ) : (
              <path
                key={i}
                d={s.d}
                fill={s.fill === undefined ? "none" : ink(s.fill)}
                stroke={s.stroke === undefined ? undefined : ink(s.stroke)}
                strokeWidth={s.width}
                strokeLinejoin="round"
                strokeLinecap="round"
                strokeDasharray={s.dashed ? "3 3" : undefined}
                opacity={s.opacity}
              />
            ),
          )}
          {areas.map((a, i) => (
            <path key={i} d={a.d} fill="transparent" onMouseEnter={() => setOver(i)} onMouseLeave={() => setOver(null)} />
          ))}
        </svg>
        <Tooltip tip={here?.tip ?? null} ink={ink} />
      </div>
    </div>
  );
}
