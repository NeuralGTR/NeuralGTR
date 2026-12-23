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
  write("quiz", { title: "Tables", questions: [{ question: "What is 3 x 4?", options: ["7", "12", "34"], answer: "B", explanation: "Three fours." }, { question: "Which are even?", options: ["2", "3", "4"], answer: ["A", "C"] }] }),
  write("flashcards", { title: "Capitals", cards: [{ front: "France", back: "Paris" }, { front: "Peru", back: "Lima" }, { front: "Kenya", back: "Nairobi" }] }),
  write("quiz", { questions: [{ question: "Which way?", options: ["Left", "Right"], answer: "A" }], multi: false }),
  { kind: "quiz", source: "{" },
  { kind: "reply", source: "Here you go.\n\n**1. What is 3 x 4?**\nA) 7\nB) 12\nAnswer: B\n\n**2. What is 2 x 5?**\nA) 10\nB) 25\nAnswer: A\n\nTell me how it went." },
  { kind: "reply", source: "**Front:** France\n**Back:** Paris\n\n**Front:** Peru\n**Back:** Lima\n\n**Front:** Kenya\n**Back:** Nairobi" },
  { kind: "reply", source: "Two ways to go:\n\nBy train\nA) slow\nB) cheap\n\nBy plane\nA) fast\nB) dear" },
];

it("gives the native app what it draws", async () => {
  const all = ASKS.map((ask) => ({ ask, value: visualOf(ask) }));
  expect(all.map((a) => a.value.kind)).toEqual(["chart", "chart", "chart", "chart", "chart", "wrong", "choices", "choices", "chart", "quiz", "flashcards", "choices", "wrong", "reply", "reply", "reply"]);
  // The last is two lists, not a quiz: it stays as it was written.
  expect(all.at(-1)!.value).toEqual({ kind: "reply", text: ASKS.at(-1)!.source });
  // What the app asks about next: the blocks those replies have now.
  for (const { value } of [...all]) {
    const [, kind, source] = (value.kind === "reply" && value.text.match(/```(quiz|flashcards)\n(.*)\n```/)) || [];
    if (kind) all.push({ ask: { kind, source }, value: visualOf({ kind, source }) });
  }
  expect(all.slice(ASKS.length).map((a) => a.value.kind)).toEqual(["quiz", "flashcards"]);
  await expect(JSON.stringify(all, null, 1) + "\n").toMatchFileSnapshot(path.join(import.meta.dirname, "../../../app/fixtures/visuals.json"));
});
