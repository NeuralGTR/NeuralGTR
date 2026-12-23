import { describe, expect, it } from "vitest";

import { parseChart } from "./chart";
import { chartSvg, chartTable, chartToDraw, drawChart, type ChartShape } from "./chart-drawing";

const spec = (o: object) => {
  const r = parseChart(JSON.stringify(o));
  if (!r.ok) throw new Error(r.error);
  return r.spec;
};
const paths = (shapes: ChartShape[]) => shapes.flatMap((s) => (s.kind === "path" ? [s] : []));
const words = (shapes: ChartShape[]) => shapes.flatMap((s) => (s.kind === "words" ? [s.words] : []));
/** The y a shape starts at and goes to. */
const ys = (d: string) => [...d.matchAll(/[MLV](?:[-\d.]+,)?([-\d.]+)/g)].map((m) => Number(m[1]));

describe("a chart as shapes", () => {
  it("draws bars from zero, as tall as their numbers", () => {
    const { shapes, legend } = drawChart(spec({ type: "bar", x: ["a", "b"], series: [{ name: "n", data: [10, -5] }], unit: "%" }));
    const [up, down] = paths(shapes).filter((s) => s.fill === 0);
    const tall = (d: string) => Math.max(...ys(d)) - Math.min(...ys(d));
    expect(tall(up.d) / tall(down.d)).toBeGreaterThan(1.7);
    expect(Math.max(...ys(up.d))).toBeCloseTo(Math.min(...ys(down.d)));
    expect(words(shapes)).toEqual(expect.arrayContaining(["0%", "10%", "a", "b"]));
    expect(legend).toEqual([]);
  });

  it("stacks what is stacked, and highlights only the label the pointer is over", () => {
    const s = spec({ type: "bar", stacked: true, x: ["a", "b"], series: [{ name: "n", data: [1, 2] }, { name: "m", data: [3, 4] }] });
    const [first, second] = paths(drawChart(s).shapes).filter((p) => typeof p.fill === "number");
    expect(Math.min(...ys(first.d))).toBeGreaterThan(Math.max(...ys(second.d)) - 3);
    const dim = paths(drawChart(s, 1).shapes).filter((p) => typeof p.fill === "number").map((p) => p.opacity);
    expect(dim).toEqual([0.45, 0.45, 1, 1]);
  });

  it("breaks a line where a number is missing", () => {
    const { shapes, areas } = drawChart(spec({ type: "line", x: ["a", "b", "c", "d"], series: [{ name: "n", data: [1, null, 2, 3] }] }));
    const line = paths(shapes).find((p) => p.stroke === 0);
    expect(line?.d.match(/M/g)).toHaveLength(2);
    expect(areas.map((a) => a.tip.rows.length)).toEqual([1, 0, 1, 1]);
  });

  it("gives every point of a scatter chart its place and numbers", () => {
    const { areas } = drawChart(spec({ type: "scatter", xLabel: "Age", series: [{ name: "s", data: [[1, 2], [3, 40]] }] }));
    expect(areas[1].tip.rows).toEqual([{ name: "Age", value: "3", ink: 0 }, { name: "y", value: "40", ink: 0 }]);
    expect(areas[1].box.x).toBeGreaterThan(areas[0].box.x);
    expect(areas[1].box.y).toBeLessThan(areas[0].box.y);
  });

  it("folds the smallest slices of a pie into one, and leaves out what is not positive", () => {
    const data = [10, 9, 8, 7, 6, 5, 4, 3, 2, 0, -1];
    const { legend } = drawChart(spec({ type: "pie", x: data.map((_, i) => `s${i}`), series: [{ data }] }));
    expect(legend).toHaveLength(8);
    expect(legend[0]).toEqual({ name: "s0", ink: 0, extra: "19%" });
    expect(legend[7]).toMatchObject({ name: "Other", extra: "9.3%" });
    expect(words(drawChart(spec({ type: "donut", x: ["a", "b"], series: [{ name: "Sold", data: [1, 2] }] })).shapes)).toEqual(["3", "Sold"]);
  });

  it("writes no label of the model's into the file as markup", () => {
    const s = spec({ type: "bar", x: ["<script>", "b"], series: [{ name: "n", data: [1, 2] }] });
    const svg = chartSvg(drawChart(s), (i) => `ink-${i}`);
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain('fill="ink-0"');
  });

  it("has its numbers as a table, and all a client needs to draw it", () => {
    const s = spec({ type: "bar", title: "Sold: 2026", horizontal: true, x: ["a", "b"], series: [{ name: "n", data: [1, null] }] });
    expect(chartTable(s)).toEqual({ head: ["", "n"], rows: [["a", "1"], ["b", ""]] });
    expect(chartToDraw(s)).toMatchObject({ label: "bar", title: "Sold: 2026", says: "Sold: 2026", across: false, file: "sold-2026", csv: ",n\na,1\nb," });
  });
});
