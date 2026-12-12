/**
 * Visual answers (docs/product/web.md#visual-answers): what GTR is told about the visuals the chat
 * draws (tables, charts, diagrams, callouts), and the table helpers behind the table
 * toolbar (sort, copy, CSV). Pure, so it is tested.
 */
import { anyPhrase } from "@/lib/text-languages";
import { csvCell } from "@/lib/visuals/chart";

/**
 * Added to the system prompt when Settings -> Visual answers is on. It describes formats,
 * not opinions: when a visual makes an answer clearer, and how to write each one.
 */
export const VISUALS_PROMPT = `This chat renders rich formatting. When it makes an answer clearer, use it; for short or conversational answers, plain text is best.
- Tables: GitHub markdown tables for comparisons, specs, options, schedules and any data with rows and columns. One idea per column, units in the header.
- Charts: a fenced \`\`\`chart block with JSON, for numbers worth seeing (trends, shares, comparisons). Use only numbers you know or were given; say when they are estimates. Format:
\`\`\`chart
{"type": "bar", "title": "Title", "x": ["A", "B", "C"], "series": [{"name": "Series", "data": [1, 2, 3]}], "unit": "%"}
\`\`\`
  type is bar, line, area, pie, donut or scatter. Optional: "stacked": true, "horizontal": true, "xLabel", "yLabel". Scatter data is [[x, y], ...]. Up to 8 series.
- Diagrams: a fenced \`\`\`mermaid block for processes, flows, timelines, hierarchies, sequences, states, relationships and mind maps (flowchart, sequenceDiagram, timeline, mindmap, stateDiagram-v2, erDiagram, gantt, pie, quadrantChart). Quote labels that contain punctuation: A["Step (1)"].
- Illustrations: a fenced \`\`\`svg block (viewBox, no scripts) for simple drawings such as geometry, layouts or labelled parts.
- Quizzes: when the user wants to test or practise what they learned, a fenced \`\`\`quiz block the chat runs interactively (it checks answers and scores):
\`\`\`quiz
{"title": "Title", "questions": [{"question": "Question?", "options": ["First", "Second", "Third", "Fourth"], "answer": 1, "explanation": "Why the second is right."}]}
\`\`\`
  answer is the 0-based index of the correct option, or a list of indexes for select-all questions. Do not reveal the answers outside the block.
- Flashcards: for memorising terms, words or facts, a fenced \`\`\`flashcards block: {"title": "Title", "cards": [{"front": "Term", "back": "Meaning"}]}.
- Questions: when you need the user to choose before you can go on (which option, what level, what format), end the reply with a fenced \`\`\`choices block; the chat shows the options as buttons and sends the one picked as the user's reply: {"question": "Question?", "options": ["First", {"label": "Second", "description": "Short detail"}], "multi": false}. Ask only when the answer really depends on it, keep it to one question with 2 to 6 options, and set "multi": true when several can apply.
- Callouts: a blockquote starting with [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION] for a key point or caveat.
- Math: LaTeX between \\( \\) inline or \\[ \\] for display.
Explain in words too: a visual supports the answer, it does not replace it.`;

/** Models with less context than this get no visuals prompt (it would crowd out the chat). */
export const VISUALS_MIN_CONTEXT = 4096;

export type CellValue = string;

export interface TableData {
  head: CellValue[];
  rows: CellValue[][];
}

/** A number in a table cell ("1,234", "$5.2", "-3%", "12 ms"), or null for text. */
export function cellNumber(s: string): number | null {
  const m = s
    .trim()
    .replace(/^[~≈<>]=?\s*/, "")
    .match(/^([-+−]?)[$€£¥]?\s*([\d,]*\.?\d+)\s*(%|[kKmMbB]|[a-zA-Zµ/°]{1,4})?$/);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const scale = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, b: 1e9, B: 1e9 }[m[3] ?? ""] ?? 1;
  return (m[1] === "-" || m[1] === "−" ? -1 : 1) * n * scale;
}

/** True when most non-empty cells of a column are numbers (right-aligned, sorted numerically). */
export function isNumericColumn(rows: CellValue[][], col: number): boolean {
  const cells = rows.map((r) => (r[col] ?? "").trim()).filter((c) => c && c !== "-" && c !== "—");
  return cells.length > 0 && cells.filter((c) => cellNumber(c) !== null).length / cells.length >= 0.8;
}

export type SortDir = "asc" | "desc";

/** Rows sorted by a column: numbers numerically, text with natural order; blanks last. */
export function sortRows(rows: CellValue[][], col: number, dir: SortDir): CellValue[][] {
  const numeric = isNumericColumn(rows, col);
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = (a.r[col] ?? "").trim();
      const y = (b.r[col] ?? "").trim();
      if (!x || !y) return !x && !y ? a.i - b.i : !x ? 1 : -1;
      if (numeric) {
        const nx = cellNumber(x);
        const ny = cellNumber(y);
        if (nx !== null && ny !== null && nx !== ny) return (nx - ny) * sign;
        if (nx === null || ny === null) return nx === null ? 1 : -1;
      }
      return collator.compare(x, y) * sign || a.i - b.i;
    })
    .map(({ r }) => r);
}

export const tableCsv = ({ head, rows }: TableData): string => [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");

/** Tab-separated, so a paste into a spreadsheet keeps the columns. */
export const tableTsv = ({ head, rows }: TableData): string =>
  [head, ...rows].map((r) => r.map((c) => c.replace(/[\t\n]+/g, " ")).join("\t")).join("\n");

export function tableMarkdown({ head, rows }: TableData): string {
  const cell = (c: string) => c.replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `| ${head.map(cell).join(" | ")} |`,
    `| ${head.map((_, i) => (isNumericColumn(rows, i) ? "---:" : "---")).join(" | ")} |`,
    ...rows.map((r) => `| ${head.map((_, i) => cell(r[i] ?? "")).join(" | ")} |`),
  ].join("\n");
}

/** The columns a table's Chart button can plot: numeric ones other than the label column. */
export function chartableColumns({ head, rows }: TableData): number[] {
  if (rows.length < 2 || rows.length > 60) return [];
  const numeric = head.map((_, i) => isNumericColumn(rows, i));
  const labelCol = numeric.findIndex((n) => !n);
  return labelCol < 0 ? [] : head.map((_, i) => i).filter((i) => numeric[i]);
}

/**
 * A ```chart source for one numeric column of a table (the table's Chart button), against
 * the first text column. One column at a time: columns usually have different units, and
 * one axis must not mix them. Null when there is nothing to plot.
 */
export function tableChart({ head, rows }: TableData, col: number): string | null {
  if (!chartableColumns({ head, rows }).includes(col)) return null;
  const labelCol = head.findIndex((_, i) => !isNumericColumn(rows, i));
  const pct = rows.some((r) => /%\s*$/.test(r[col] ?? ""));
  return JSON.stringify({
    type: "bar",
    title: head[col] || `Column ${col + 1}`,
    x: rows.map((r) => r[labelCol] ?? ""),
    series: [{ name: head[col] || `Column ${col + 1}`, data: rows.map((r) => cellNumber(r[col] ?? "")) }],
    ...(pct ? { unit: "%" } : {}),
    horizontal: rows.length > 8,
  });
}

export type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

/** The GitHub alert a blockquote opens with ("[!NOTE]"), if any. */
export function calloutKind(firstText: string): CalloutKind | null {
  const m = firstText.match(/^\s*\[!(note|tip|important|warning|caution)\]/i);
  return m ? (m[1].toLowerCase() as CalloutKind) : null;
}

/**
 * A GitHub alert written without its blockquote ("[!NOTE] Text" on its own line, which models often
 * do) becomes one ("> [!NOTE]\n> Text"), so it draws as a callout instead of showing the marker.
 * The marker's paragraph (up to a blank line) goes into the quote; code blocks are left alone. Markers stacked with
 * nothing between them ("[!TIP]\n[!TIP]", "[!TIP]\n[!NOTE]": Gemma 4, probed 2026-11-26) make one callout, of the last kind.
 */
export function quoteBareCallouts(text: string): string {
  if (!/\[!(note|tip|important|warning|caution)\]/i.test(text)) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  let quoting = false;
  for (const line of lines) {
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (f && (!fence || line.trim().startsWith(fence))) fence = fence ? null : f[1];
    if (fence !== null || f) {
      quoting = false;
      out.push(line);
      continue;
    }
    const m = line.match(/^\s*\[!(note|tip|important|warning|caution)\]\s*(.*)$/i);
    if (m) {
      if (quoting && /^> \[!\w+\]$/.test(out[out.length - 1])) out.pop();
      else if (out.length && out[out.length - 1].trim() && !out[out.length - 1].startsWith(">")) out.push("");
      out.push(`> [!${m[1].toUpperCase()}]`);
      if (m[2]) out.push(`> ${m[2]}`);
      quoting = true;
      continue;
    }
    if (quoting && line.trim() && !line.startsWith(">")) {
      out.push(`> ${line}`);
      continue;
    }
    quoting = false;
    out.push(line);
  }
  return out.join("\n");
}

/** Saves text as a file in the browser. */
export function downloadText(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file name from a title: "Revenue by region" -> "revenue-by-region". */
export const fileSlug = (title: string | undefined, fallback: string) =>
  (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50) || fallback;

/*
 * Per-message format hints. A system-prompt guide alone is not enough for a small model:
 * it answers "quiz me" with a plain list. When a message clearly asks for a visual, a short
 * hint in the formats this model writes reliably goes at the end of that message (only in
 * what is sent; the chat shows the message as typed). Quizzes and flashcards use lettered
 * text (splitTextQuiz / splitTextFlashcards in lib/visuals/quiz.ts draw it); charts and diagrams
 * use their fenced blocks.
 */

export type VisualKind = "quiz" | "flashcards" | "diagram" | "chart" | "table";

// What each kind is called, in each language the rules cover (lib/text-languages.ts); checked in this order.
const VISUAL_WORDS: [VisualKind, RegExp][] = [
  [
    "flashcards",
    anyPhrase({
      en: "flash ?cards?",
      es: "tarjetas de (estudio|memoria)|fichas de estudio",
      pt: "cartões de (estudo|memorização)|flashcards?",
      fr: "fiches de révision|cartes mémoire",
      de: "karteikarten|lernkarten",
      it: "schede di studio|flashcards?",
    }),
  ],
  [
    "quiz",
    anyPhrase({
      en: "quiz|quizzes|test me|test my|practice (questions|test|quiz)|multiple[- ]choice|mcqs?|exam questions",
      es: "cuestionario|examen de práctica|pregúntame|preguntas tipo test|opción múltiple",
      pt: "questionário|me teste|múltipla escolha|perguntas de prova",
      fr: "questionnaire|interroge-moi|qcm|choix multiples?",
      de: "teste mich|frag mich ab|prüfungsfragen",
      it: "questionario|interrogami|scelta multipla|domande d'esame",
    }),
  ],
  [
    "diagram",
    anyPhrase({
      en: "diagram|flow ?chart|mind ?map|timeline|sequence diagram|state diagram|org chart|er diagram",
      es: "diagrama( de flujo)?|mapa mental|línea de tiempo|cronología|organigrama",
      pt: "diagrama|fluxograma|mapa mental|linha do tempo|organograma",
      fr: "diagramme|organigramme|carte mentale|carte heuristique|frise chronologique",
      de: "flussdiagramm|ablaufdiagramm|mindmap|zeitleiste|zeitstrahl|organigramm",
      it: "diagramma( di flusso)?|mappa mentale|linea del tempo|organigramma",
    }),
  ],
  [
    "chart",
    anyPhrase({ en: "chart|graph|plot", es: "gráfic[oa]", pt: "gráfico", fr: "graphique|courbe", de: "diagramm|schaubild", it: "grafico" }),
  ],
  ["table", anyPhrase({ en: "table|tabulate|spreadsheet", es: "tabla", pt: "tabela", fr: "tableau", de: "tabelle", it: "tabella" })],
];

/** What a message asks for, if it clearly asks for a visual. */
export function visualRequest(text: string): VisualKind | null {
  return VISUAL_WORDS.find(([, words]) => words.test(text))?.[0] ?? null;
}

/** Hints are wrapped in these tags so the server can leave them out of web search queries. */
export const HINT_OPEN = "<format-hint>";
export const HINT_CLOSE = "</format-hint>";
export const stripHint = (text: string) => text.replace(/\s*<format-hint>[\s\S]*?<\/format-hint>\s*/g, "").trim();

const HINTS: Record<VisualKind, string> = {
  quiz: `Write a multiple-choice quiz of 5 to 10 questions. Put a one-line intro first, then each question in exactly this format:

**1. Question?**
A) option
B) option
C) option
D) option
Answer: B
Explanation: one sentence.

Exactly one option is correct; vary which letter it is. Check every answer before writing it. The chat turns this into an interactive quiz that hides the answers, so do not list them anywhere else.`,
  flashcards: `Write 6 to 15 flashcards. Put a one-line intro first, then each card in exactly this format:

Front: term or question
Back: meaning or answer

The chat turns these into flip cards.`,
  diagram: `Draw it as a fenced \`\`\`mermaid block (flowchart TD, sequenceDiagram, timeline, mindmap or stateDiagram-v2, whichever fits). Quote labels that contain punctuation, like A["Step (1)"]. Explain it briefly in words too.`,
  chart: `Draw it as a fenced \`\`\`chart block of JSON, for example:
\`\`\`chart
{"type": "bar", "title": "Title", "x": ["A", "B", "C"], "series": [{"name": "Series", "data": [1, 2, 3]}], "unit": "%"}
\`\`\`
type is bar, line, area, pie, donut or scatter. Use only numbers you know or were given, and say if they are estimates. Explain it briefly in words too.`,
  table: `Use a GitHub markdown table for the data (units in the header).`,
};

/** The hint for a message, wrapped for the server, or "" when none applies. */
export function visualHint(text: string): string {
  const kind = visualRequest(text);
  return kind ? `\n\n${HINT_OPEN}\n(${HINTS[kind]})\n${HINT_CLOSE}` : "";
}

/**
 * Asking for a quiz or flashcards skips automatic search: the topic is almost always general
 * knowledge, and search results pull the reply into a cited-answer shape instead of a quiz.
 * The Search button still forces it.
 */
export const visualSkipsSearch = (kind: VisualKind | null) => kind === "quiz" || kind === "flashcards";
