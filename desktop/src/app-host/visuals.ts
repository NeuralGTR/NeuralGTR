/**
 * Visual answers for the native app (docs/product/desktop-core.md#visual-answers): a chart or a question a model wrote, or
 * the column of a table, read by the web app's own code. A chart comes back as shapes, with its numbers already in words.
 */

import { chartToDraw, type ChartToDraw } from "@/lib/visuals/chart-drawing";
import { parseChart } from "@/lib/visuals/chart";
import { parseChoices, type Choices } from "@/lib/visuals/choices";
import { tableChart } from "@/lib/visuals/visuals";

/** Longer than any chart worth reading, and short enough to answer at once. */
const LONGEST = 200_000;

export type Visual = { kind: "chart"; chart: ChartToDraw } | { kind: "choices"; choices: Choices } | { kind: "wrong"; error: string };

const chart = (source: string): Visual => {
  const read = parseChart(source);
  return read.ok ? { kind: "chart", chart: chartToDraw(read.spec) } : { kind: "wrong", error: read.error };
};

export function visualOf(a: Record<string, unknown>): Visual {
  const source = typeof a.source === "string" ? a.source : "";
  const row = (r: unknown) => (Array.isArray(r) ? r.map(String) : []);
  if (source.length > LONGEST) throw new Error("Too long to draw.");
  if (a.kind === "chart") return chart(source);
  if (a.kind === "choices") {
    const read = parseChoices(source);
    return read.ok ? { kind: "choices", choices: read.value } : { kind: "wrong", error: read.error };
  }
  if (a.kind === "table") {
    const drawn = tableChart({ head: row(a.head), rows: Array.isArray(a.rows) ? a.rows.map(row) : [] }, Number(a.column));
    if (drawn) return chart(drawn);
  }
  throw new Error("Not something to draw.");
}
