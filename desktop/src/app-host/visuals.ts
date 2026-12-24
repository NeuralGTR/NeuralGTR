/**
 * Visual answers for the native app (docs/product/desktop-core.md#visual-answers): a chart, a question, a quiz, cards or a formula a
 * model wrote, or the column of a table, read by the web app's own code. A chart comes back as shapes, with its numbers already in words.
 */

import { translator } from "@/lib/i18n/core";
import { chartToDraw, drawChart, type ChartShape, type ChartToDraw } from "@/lib/visuals/chart-drawing";
import { parseChart } from "@/lib/visuals/chart";
import { parseChoices, quizQuestionAsChoices, type Choices } from "@/lib/visuals/choices";
import { parseFlashcards, parseQuiz, splitTextFlashcards, splitTextQuiz, type Flashcards, type Quiz } from "@/lib/visuals/quiz";
import { quoteBareCallouts, tableChart } from "@/lib/visuals/visuals";

import { drawer, type Drawer } from "./diagrams.js";
import { formula, type Formula } from "./formula.js";

/** Longer than any chart worth reading, and short enough to answer at once. */
const LONGEST = 200_000;

export type Visual =
  | { kind: "chart"; chart: ChartToDraw }
  /** A chart's shapes with the pointer over one of its labels. */
  | { kind: "lit"; shapes: ChartShape[] }
  | { kind: "choices"; choices: Choices }
  | { kind: "quiz"; quiz: Quiz }
  | { kind: "flashcards"; flashcards: Flashcards }
  | { kind: "math"; formula: Formula }
  /** The page that draws diagrams, which the window opens once it has one to draw. */
  | Drawer
  | { kind: "reply"; text: string }
  | { kind: "wrong"; error: string };

/** `at`: the label the pointer is over. */
const chart = (source: string, at: unknown): Visual => {
  const read = parseChart(source);
  if (!read.ok) return { kind: "wrong", error: read.error };
  const over = typeof at === "number" && at in read.spec.x;
  return over ? { kind: "lit", shapes: drawChart(read.spec, at).shapes } : { kind: "chart", chart: chartToDraw(read.spec) };
};

const fence = (kind: string, value: unknown) => `\`\`\`${kind}\n${JSON.stringify(value)}\n\`\`\``;

/** A whole reply with a quiz or cards written as lettered text put into the block they were meant to be (`Markdown` in markdown.tsx). */
function reply(text: string): string {
  const quiz = splitTextQuiz(text);
  if (quiz?.quiz) return [quiz.before, fence("quiz", quiz.quiz), quiz.after].map(quoteBareCallouts).join("\n\n");
  const cards = splitTextFlashcards(text);
  if (cards?.cards) return [cards.before, fence("flashcards", cards.cards), cards.after].map(quoteBareCallouts).join("\n\n");
  return quoteBareCallouts(text);
}

export function visualOf(a: Record<string, unknown>): Visual {
  const source = typeof a.source === "string" ? a.source : "";
  const row = (r: unknown) => (Array.isArray(r) ? r.map(String) : []);
  if (source.length > LONGEST) throw new Error(translator("code")("hostErrors.tooLongToDraw"));
  if (a.kind === "drawer") return drawer();
  if (a.kind === "chart") return chart(source, a.at);
  if (a.kind === "math") {
    try {
      return { kind: "math", formula: formula(source, a.display === true) };
    } catch (e) {
      return { kind: "wrong", error: e instanceof Error ? e.message : String(e) };
    }
  }
  if (a.kind === "reply") return { kind: "reply", text: reply(source) };
  if (a.kind === "flashcards") {
    const read = parseFlashcards(source);
    return read.ok ? { kind: "flashcards", flashcards: read.value } : { kind: "wrong", error: read.error };
  }
  // Some models write a question to the user as a quiz of one.
  const asked = a.kind === "quiz" ? quizQuestionAsChoices(`\`\`\`quiz\n${source}\n\`\`\``).match(/^```choices\n(.*)\n```$/)?.[1] : undefined;
  if (a.kind === "quiz" && !asked) {
    const read = parseQuiz(source);
    return read.ok ? { kind: "quiz", quiz: read.value } : { kind: "wrong", error: read.error };
  }
  if (a.kind === "choices" || asked) {
    const read = parseChoices(asked ?? source);
    return read.ok ? { kind: "choices", choices: read.value } : { kind: "wrong", error: read.error };
  }
  if (a.kind === "table") {
    const drawn = tableChart({ head: row(a.head), rows: Array.isArray(a.rows) ? a.rows.map(row) : [] }, Number(a.column));
    if (drawn) return chart(drawn, a.at);
  }
  throw new Error("Not something to draw.");
}
