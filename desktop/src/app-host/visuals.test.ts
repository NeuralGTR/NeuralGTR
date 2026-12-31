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
  { kind: "math", source: "\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}", display: true },
  { kind: "math", source: "x^2 + y_1", display: false },
  { kind: "math", source: "\\frac{a", display: true },
  { kind: "reply", source: "Two ways to go:\n\nBy train\nA) slow\nB) cheap\n\nBy plane\nA) fast\nB) dear" },
];

it("gives the native app what it draws", async () => {
  const all = ASKS.map((ask) => ({ ask, value: visualOf(ask) }));
  expect(all.map((a) => a.value.kind)).toEqual(["chart", "chart", "chart", "chart", "chart", "wrong", "choices", "choices", "chart", "quiz", "flashcards", "choices", "wrong", "reply", "reply", "math", "math", "wrong", "reply"]);
  // The last is two lists, not a quiz: it stays as it was written.
  expect(all.at(-1)!.value).toEqual({ kind: "reply", text: ASKS.at(-1)!.source });
  // What the app asks about next: the blocks those replies have now.
  for (const { value } of [...all]) {
    const [, kind, source] = (value.kind === "reply" && value.text.match(/```(quiz|flashcards)\n(.*)\n```/)) || [];
    if (kind) all.push({ ask: { kind, source }, value: visualOf({ kind, source }) });
  }
  expect(all.slice(ASKS.length).map((a) => a.value.kind)).toEqual(["quiz", "flashcards"]);
  // Wider than a phone.
  const long = { kind: "math", source: "a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12} = 0", display: false };
  all.push({ ask: long, value: visualOf(long) });
  expect(all.at(-1)!.value.kind).toBe("math");
  // A chart again, with the pointer over its second label.
  const over = [0, 1, 8].map((i) => ({ ...ASKS[i], at: 1 }));
  all.push(...over.map((ask) => ({ ask, value: visualOf(ask) })));
  expect(all.slice(-3).map((a) => a.value.kind)).toEqual(["lit", "lit", "lit"]);
  expect(visualOf({ ...ASKS[0], at: 99 }).kind).toBe("chart");
  // The chart of the README's pictures (`readme` in app/crates/ngtr-app/src/chats_sample.rs), always the last.
  const readme = write("chart", { type: "bar", title: "Spending by month", x: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"], series: [{ name: "Groceries", data: [412, 388, 455, 430, 401, 468] }, { name: "Eating out", data: [120, 95, 160, 140, 185, 150] }], unit: "$" });
  all.push({ ask: readme, value: visualOf(readme) });
  await expect(JSON.stringify(all, null, 1) + "\n").toMatchFileSnapshot(path.join(import.meta.dirname, "../../../app/fixtures/visuals.json"));
});

it("draws a formula as shapes, with where its line is, and says what is wrong with one", () => {
  const math = (source: string, display = false) => visualOf({ kind: "math", source, display });
  const x = math("x");
  if (x.kind !== "math") throw new Error("not drawn");
  // Half an em or so, on the line.
  expect(x.formula.width).toBeCloseTo(0.572, 2);
  expect(x.formula.depth).toBeLessThan(0.05);
  const sum = math("x + y = z");
  if (sum.kind !== "math") throw new Error("not drawn");
  expect(sum.formula.width).toBeGreaterThan(4);
  expect(sum.formula.svg.match(/<svg/g)).toHaveLength(1);
  const [inline, display] = [math("\\sum_{i=1}^n i"), math("\\sum_{i=1}^n i", true)];
  if (inline.kind !== "math" || display.kind !== "math") throw new Error("not drawn");
  expect(display.formula.height).toBeGreaterThan(inline.formula.height * 1.5);
  expect(display.formula.depth).toBeGreaterThan(0.5);
  for (const f of ["\\begin{pmatrix}a & b\\\\c & d\\end{pmatrix}", "\\mathbb{R} \\ne \\boldsymbol{\\alpha}", "\\begin{aligned}a &= 1\\\\b &= 2\\end{aligned}", "\\cancel{x} \\color{red}{y}"]) expect(math(f, true).kind, f).toBe("math");
  expect(math("\\nope")).toEqual({ kind: "wrong", error: "Undefined control sequence \\nope" });
  // What one defines is gone after it, and one that never ends is stopped.
  expect(math("\\newcommand{\\mine}{z}\\mine").kind).toBe("math");
  expect(math("\\mine").kind).toBe("wrong");
  expect(math("\\def\\a{\\a\\a}\\a").kind).toBe("wrong");
  // No address in one is ever drawn.
  expect(math("\\href{https://example.com}{x}").kind).toBe("wrong");
});
