"use client";

import { useTranslations } from "next-intl";
import { Children, cloneElement, isValidElement, useMemo, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { ChevronDownIcon } from "@/components/ui/icons";
import { chartableColumns, downloadText, isNumericColumn, sortRows, tableChart, tableCsv, tableTsv, type SortDir, type TableData } from "@/lib/visuals/visuals";

import { ChartBlock } from "./chart-block";
import { toolBtn, VisualFrame } from "./visual-frame";

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  children?: HastNode[];
}

const text = (n: HastNode): string => n.value ?? (n.children ?? []).map(text).join("");
const find = (n: HastNode | undefined, tag: string): HastNode[] =>
  !n ? [] : (n.children ?? []).flatMap((c) => (c.tagName === tag ? [c] : find(c, tag)));

/** Reads a markdown table's text out of the syntax tree. */
function tableData(node: HastNode | undefined): TableData {
  const rows = find(node, "tr").map((tr) => (tr.children ?? []).filter((c) => c.tagName === "th" || c.tagName === "td").map((c) => text(c).trim()));
  return { head: rows[0] ?? [], rows: rows.slice(1) };
}

type El = ReactElement<{ children?: ReactNode; className?: string; onClick?: () => void }>;
const elements = (n: ReactNode) => Children.toArray(n).filter(isValidElement) as El[];

/**
 * A markdown table in a reply, made interactive: click a header to sort (numbers sort as
 * numbers), filter rows, copy for a spreadsheet, download CSV, or chart the numeric columns.
 * Cells keep their formatting (links, bold, code) since the rendered rows are reordered,
 * not re-rendered from text.
 */
export function DataTable({ node, children, streaming, ...props }: ComponentProps<"table"> & { node?: HastNode; streaming: boolean }) {
  const t = useTranslations("chat.dataTable");
  const data = useMemo(() => tableData(node), [node]);
  const [sort, setSort] = useState<{ col: number; dir: SortDir } | null>(null);
  const [filter, setFilter] = useState("");
  /** The column the Chart view plots (null = table view). */
  const [chart, setChart] = useState<number | null>(null);

  const numeric = useMemo(() => data.head.map((_, i) => isNumericColumn(data.rows, i)), [data]);
  const chartable = useMemo(() => chartableColumns(data), [data]);
  const chartSource = useMemo(() => (chart === null ? null : tableChart(data, chart)), [data, chart]);

  // The rendered <thead>/<tbody> and their rows, to reorder and annotate.
  const [thead, tbody] = elements(children);
  const headRow = thead ? elements(thead.props.children)[0] : undefined;
  const bodyRows = tbody ? elements(tbody.props.children) : [];

  const order = useMemo(() => {
    const indexed = data.rows.map((r, i) => [...r, String(i)]);
    const q = filter.trim().toLowerCase();
    const kept = q ? indexed.filter((r) => r.slice(0, -1).some((c) => c.toLowerCase().includes(q))) : indexed;
    const sorted = sort ? sortRows(kept, sort.col, sort.dir) : kept;
    return sorted.map((r) => Number(r[r.length - 1]));
  }, [data, sort, filter]);

  if (streaming || !headRow || data.rows.length === 0) {
    return (
      <div className="table-wrap">
        <table {...props}>{children}</table>
      </div>
    );
  }

  const cycle = (col: number) =>
    setSort((s) => (s?.col !== col ? { col, dir: numeric[col] ? "desc" : "asc" } : s.dir === (numeric[col] ? "desc" : "asc") ? { col, dir: s.dir === "asc" ? "desc" : "asc" } : null));
  const shown: TableData = { head: data.head, rows: order.map((i) => data.rows[i]) };
  const num = (i: number) => (numeric[i] ? "text-right! tabular-nums" : "");

  const head = cloneElement(
    headRow,
    {},
    elements(headRow.props.children).map((th, i) =>
      cloneElement(th, {
        key: i,
        className: `${th.props.className ?? ""} ${num(i)} cursor-pointer select-none hover:bg-hover`,
        onClick: () => cycle(i),
        children: (
          <span className={`inline-flex items-center gap-1 ${numeric[i] ? "flex-row-reverse" : ""}`}>
            <span>{th.props.children}</span>
            <span className={sort?.col === i ? "text-foreground" : "text-transparent"} aria-hidden>
              <ChevronDownIcon size={12} className={sort?.col === i && sort.dir === "asc" ? "rotate-180" : ""} />
            </span>
          </span>
        ),
      } as never),
    ),
  );
  const rows = order.map((i) => {
    const tr = bodyRows[i];
    if (!tr) return null;
    return cloneElement(
      tr,
      { key: i },
      elements(tr.props.children).map((td, j) => cloneElement(td, { key: j, className: `${td.props.className ?? ""} ${num(j)}` })),
    );
  });

  return (
    <VisualFrame
      label={t("table", { filtered: String(!!filter), shown: order.length, rows: data.rows.length })}
      actions={
        <>
          {chartable.length > 0 && (
            <button
              type="button"
              aria-pressed={chart !== null}
              onClick={() => setChart((c) => (c === null ? chartable[0] : null))}
              className={toolBtn}
              title={t("chartANumericColumn")}
            >
              {t("chart")}
            </button>
          )}
          <CopyButton text={tableTsv(shown)} label={t("copy")} className={toolBtn} />
          <button type="button" onClick={() => downloadText("table.csv", tableCsv(shown), "text/csv")} className={toolBtn} title={t("downloadCsv")}>
            {t("csv")}
          </button>
        </>
      }
    >
      {data.rows.length > 8 && (
        <div className="border-b border-border px-3 py-1.5">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("filterRows")}
            aria-label={t("filterRows")}
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </div>
      )}
      {chart !== null && chartSource ? (
        <div>
          {chartable.length > 1 && (
            <div className="flex flex-wrap gap-1 border-b border-border px-3 py-1.5 text-xs text-muted" role="tablist" aria-label={t("columnToChart")}>
              {chartable.map((c) => (
                <button key={c} type="button" role="tab" aria-selected={chart === c} onClick={() => setChart(c)} className={`${toolBtn} aria-selected:bg-hover aria-selected:text-foreground`}>
                  {data.head[c] || t("column", { value: c + 1 })}
                </button>
              ))}
            </div>
          )}
          <div className="-my-4 [&>figure]:rounded-none [&>figure]:border-0">
            <ChartBlock source={chartSource} streaming={false} />
          </div>
        </div>
      ) : (
        <div className="data-table max-h-[32rem] overflow-auto">
          <table {...props}>
            {cloneElement(thead, {}, head)}
            {cloneElement(tbody, {}, rows)}
          </table>
        </div>
      )}
    </VisualFrame>
  );
}
