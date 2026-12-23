/**
 * What the native app is given for a reply's charts and questions, recorded for the Rust side's tests
 * (app/crates/ngtr-app/tests/visuals.rs). After a change on purpose: `npx vitest run src/app-host/visuals.test.ts -u`,
 * then `cargo test` in app/.
 */

import path from "node:path";

import { expect, it } from "vitest";

import { visualOf } from "./visuals";

const write = (kind: string, o: object) => ({ kind, source: JSON.stringify(o) });
const ASKS: Record<string, unknown>[] = [
  write("chart", { type: "bar", title: "Revenue", x: ["2023", "2024", "2025"], series: [{ name: "EU", data: [4.1, 5.3, 6.2] }, { name: "US", data: [3.2, 4.9, 7.7] }], unit: "$B", yLabel: "Billions" }),
  write("chart", { type: "area", x: ["Mon", "Tue", "Wed", "Thu", "Fri"], series: [{ name: "Visits", data: [120, 340, null, 410, 520] }, { name: "Sign-ups", data: [20, 40, 35, 80, 95] }] }),
  write("chart", { type: "donut", title: "Share", x: ["Mac", "Windows", "Linux"], series: [{ name: "Installs", data: [45, 38, 17] }] }),
  write("chart", { type: "bar", horizontal: true, stacked: true, x: ["Reading files", "Commands", "Edits"], series: [{ name: "Done", data: [14, 6, 9] }, { name: "Failed", data: [1, 2, 0] }] }),
  write("chart", { type: "scatter", xLabel: "Size", yLabel: "Speed", series: [{ name: "Models", data: [[4, 52], [9, 31], [20, 18], [35, 9]] }] }),
  { kind: "chart", source: '{"type": "bar"' },
  write("choices", { question: "Which one next?", options: ["Tests", { label: "Docs", description: "The guide and the README" }] }),
  write("choices", { question: "Which of these?", options: ["Tests", "Docs", "Types"], multi: true }),
  { kind: "table", head: ["Day", "Sold", "Price"], rows: Array.from({ length: 10 }, (_, i) => [`Day ${i + 1}`, String(((i + 1) * 7) % 11), `$${i + 4}`]), column: 1 },
];

it("gives the native app what it draws", async () => {
  const all = ASKS.map((ask) => ({ ask, value: visualOf(ask) }));
  expect(all.map((a) => a.value.kind)).toEqual(["chart", "chart", "chart", "chart", "chart", "wrong", "choices", "choices", "chart"]);
  await expect(JSON.stringify(all, null, 1) + "\n").toMatchFileSnapshot(path.join(import.meta.dirname, "../../../app/fixtures/visuals.json"));
});
