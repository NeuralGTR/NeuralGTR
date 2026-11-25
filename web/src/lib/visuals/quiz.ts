/**
 * Interactive study blocks GTR writes (docs/product/web.md#visual-answers): a ```quiz block of
 * multiple-choice questions and a ```flashcards block of cards. Parsing and scoring are
 * pure, so they are tested; quiz-block.tsx draws them.
 */

export interface QuizQuestion {
  question: string;
  options: string[];
  /** Indexes of the correct options (more than one = "select all that apply"). */
  answers: number[];
  explanation?: string;
}

export interface Quiz {
  title?: string;
  questions: QuizQuestion[];
}

export interface Flashcard {
  front: string;
  back: string;
}

export interface Flashcards {
  title?: string;
  cards: Flashcard[];
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const MAX_ITEMS = 50;
const s = (v: unknown, max = 600) => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" || typeof v === "boolean" ? String(v) : "");

function json(source: string): Record<string, unknown> | unknown[] | null {
  try {
    const v = JSON.parse(source);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** "B", "b)", 1 (0-based index), "1" (when 1-based looks meant) or the option text -> an index. */
function answerIndex(a: unknown, options: string[]): number {
  if (typeof a === "number" && Number.isInteger(a)) return a >= 0 && a < options.length ? a : -1;
  const t = s(a).trim();
  if (!t) return -1;
  const exact = options.findIndex((o) => o.toLowerCase() === t.toLowerCase());
  if (exact >= 0) return exact;
  const letter = t.match(/^([A-Za-z])[).:]?$/);
  if (letter) {
    const i = letter[1].toUpperCase().charCodeAt(0) - 65;
    return i < options.length ? i : -1;
  }
  if (/^\d+$/.test(t)) {
    const i = Number(t) - 1;
    return i >= 0 && i < options.length ? i : -1;
  }
  // "B) Paris" or the option text with its letter prefix.
  return options.findIndex((o) => stripLetter(o).toLowerCase() === stripLetter(t).toLowerCase());
}

const stripLetter = (o: string) => o.replace(/^\s*[A-Za-z][).:]\s+/, "").trim();

export function parseQuiz(source: string): Parsed<Quiz> {
  const raw = json(source);
  if (!raw) return { ok: false, error: "The quiz is not valid JSON." };
  const o = (Array.isArray(raw) ? { questions: raw } : raw) as Record<string, unknown>;
  const list = Array.isArray(o.questions) ? o.questions : [];
  const questions: QuizQuestion[] = [];
  for (const q of list.slice(0, MAX_ITEMS)) {
    if (!q || typeof q !== "object") continue;
    const qo = q as Record<string, unknown>;
    const question = s(qo.question ?? qo.q ?? qo.prompt, 1000);
    let options = (Array.isArray(qo.options) ? qo.options : Array.isArray(qo.choices) ? qo.choices : []).map((x) => s(x, 300)).filter(Boolean).slice(0, 8);
    // True/false questions may come without options.
    if (!options.length && typeof qo.answer === "boolean") options = ["True", "False"];
    const rawAnswers = Array.isArray(qo.answer) ? qo.answer : Array.isArray(qo.answers) ? qo.answers : [qo.answer ?? qo.correct];
    const answers = [
      ...new Set(rawAnswers.map((a) => (typeof a === "boolean" ? (a ? 0 : 1) : answerIndex(a, options))).filter((i) => i >= 0)),
    ].sort((a, b) => a - b);
    if (!question || options.length < 2 || !answers.length) continue;
    // Drop "A) " prefixes: the UI letters the options itself.
    const letters = options.every((x, i) => new RegExp(`^\\s*${String.fromCharCode(65 + i)}[).:]\\s+`, "i").test(x));
    questions.push({ question, options: letters ? options.map(stripLetter) : options, answers, explanation: s(qo.explanation ?? qo.explain ?? qo.why, 1500) || undefined });
  }
  if (!questions.length) return { ok: false, error: "The quiz has no complete questions (each needs options and a correct answer)." };
  return { ok: true, value: { title: s(o.title, 120) || undefined, questions } };
}

export function parseFlashcards(source: string): Parsed<Flashcards> {
  const raw = json(source);
  if (!raw) return { ok: false, error: "The flashcards are not valid JSON." };
  const o = (Array.isArray(raw) ? { cards: raw } : raw) as Record<string, unknown>;
  const cards = (Array.isArray(o.cards) ? o.cards : [])
    .slice(0, MAX_ITEMS)
    .map((c) => {
      if (Array.isArray(c)) return { front: s(c[0]), back: s(c[1], 1500) };
      const co = (c ?? {}) as Record<string, unknown>;
      return { front: s(co.front ?? co.term ?? co.question ?? co.q), back: s(co.back ?? co.definition ?? co.answer ?? co.a, 1500) };
    })
    .filter((c) => c.front && c.back);
  if (!cards.length) return { ok: false, error: "There are no complete cards (each needs a front and a back)." };
  return { ok: true, value: { title: s(o.title, 120) || undefined, cards } };
}

/** Whether a set of picked options is exactly the right ones. */
export const isCorrect = (q: QuizQuestion, picked: number[]) =>
  picked.length === q.answers.length && [...picked].sort((a, b) => a - b).every((p, i) => p === q.answers[i]);

/** A short line for the score screen. */
export function scoreLine(correct: number, total: number): string {
  const pct = total ? Math.round((correct / total) * 100) : 0;
  return `${correct} of ${total} correct (${pct}%)`;
}

/*
 * Quizzes and flashcards written as text. Small models write a lettered quiz far more
 * reliably than JSON ("**1. What is 3 x 4?**", "A) 12", "Answer: A", "Explanation: ..."),
 * so a reply in that shape is drawn as the same interactive quiz. Headings and bold vary
 * between replies; the parser takes what models actually write.
 */

const OPTION = /^\s*(?:[-*]\s+)?(?:\*\*)?\(?([A-Ha-h])\s?[).:\]](?:\*\*)?\s+(.+?)\s*$/;
const ANSWER = /^\s*(?:[-*]\s+)?(?:\*\*)?(?:correct\s+)?answers?(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*?)\s*$/i;
const EXPLAIN = /^\s*(?:[-*]\s+)?(?:\*\*)?(?:explanation|why|reason)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*?)\s*$/i;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const OPTIONS_LABEL = /^\s*(?:\*\*)?(?:options|choices)(?:\*\*)?\s*:?\s*(?:\*\*)?\s*$/i;

const unmark = (s: string) => s.replace(/\*\*|__/g, "").replace(/^#+\s*/, "").trim();

/** "**Question 2:** What is 4 x 5?" -> "What is 4 x 5?"; a bare "Question 2" heading -> "". */
function questionText(line: string): string {
  return unmark(line)
    .replace(/^(?:question|q)\s*\d*\s*[:.)-]?\s*/i, "")
    .replace(/^\d+\s*[.)]\s*/, "")
    .trim();
}

/** Picks the correct option from "B", "B) 20", "20" or "B and D"; the text wins over a wrong letter. */
function resolveAnswer(raw: string, options: string[]): number[] {
  const t = unmark(raw).replace(/\.$/, "");
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  // "B", "B)", "B) 20", "(B) 20"
  const m = t.match(/^\(?([A-Ha-h])(?:\s*[).:\]]\s*(.*)|\s*$)/);
  if (m) {
    const byText = m[2] ? options.findIndex((o) => norm(o) === norm(m[2])) : -1;
    if (byText >= 0) return [byText];
    const i = m[1].toUpperCase().charCodeAt(0) - 65;
    if (i < options.length) return [i];
  }
  const exact = options.findIndex((o) => norm(o) === norm(t));
  if (exact >= 0) return [exact];
  // "A and C", "A, C"
  const letters = t.match(/^([A-Ha-h])(?:\s*(?:,|and|&)\s*([A-Ha-h]))+$/i);
  if (letters) {
    const all = [...t.matchAll(/[A-Ha-h]/g)].map((x) => x[0].toUpperCase().charCodeAt(0) - 65).filter((i) => i < options.length);
    if (all.length) return [...new Set(all)].sort((a, b) => a - b);
  }
  return [];
}

export interface TextQuizSplit {
  /** Markdown before the quiz (the reply's opening line). */
  before: string;
  /** The quiz, or null while it is still being written. */
  quiz: Quiz | null;
  /** Markdown after the quiz. */
  after: string;
}

interface QuizItem {
  /** Line span in the reply. */
  start: number;
  end: number;
  question: string;
  options: string[];
  /** The answer as written ("B", "B) 20"), "" when missing. */
  answer: string;
  explanation: string;
}

/** The lettered questions in a reply, as written (no answers resolved yet). */
function quizItems(text: string): { lines: string[]; items: QuizItem[] } {
  const lines = text.split("\n");
  const items: QuizItem[] = [];
  let cur: QuizItem | null = null;
  let explaining = false;

  const close = () => {
    if (cur) items.push(cur);
    cur = null;
    explaining = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const opt = line.match(OPTION);
    if (opt && (!cur || (!cur.answer && cur.options.length < 8))) {
      if (!cur) {
        // The question is the nearest prose line above; skip bare "Question 3" headings.
        let q = "";
        let start = i;
        for (let k = i - 1; k >= 0 && k >= i - 6; k--) {
          if (!lines[k].trim()) continue;
          if (ANSWER.test(lines[k]) || EXPLAIN.test(lines[k]) || RULE.test(lines[k])) break;
          if (OPTIONS_LABEL.test(lines[k])) continue;
          const t = questionText(lines[k]);
          start = k;
          if (t) {
            q = t;
            // Include a "Question 2" heading right above it in the quiz's span.
            if (k > 0 && lines[k - 1].trim() && !questionText(lines[k - 1]) && !RULE.test(lines[k - 1])) start = k - 1;
            break;
          }
        }
        cur = { start, end: i, question: q, options: [], answer: "", explanation: "" };
      }
      cur.options.push(unmark(opt[2]));
      cur.end = i;
      continue;
    }
    if (!cur) continue;
    const ans = line.match(ANSWER);
    if (ans) {
      // The model sometimes repeats the answer after the explanation; the first one counts.
      if (!cur.answer) {
        cur.answer = ans[1] || (lines[i + 1] ?? "").trim();
        if (!ans[1]) i++;
      }
      explaining = false;
      cur.end = i;
      continue;
    }
    const exp = line.match(EXPLAIN);
    if (exp && cur.answer) {
      cur.explanation = exp[1];
      explaining = true;
      cur.end = i;
      continue;
    }
    if (!line.trim()) {
      if (explaining && cur.explanation) explaining = false;
      continue;
    }
    if (RULE.test(line)) {
      cur.end = i;
      close();
      continue;
    }
    if (explaining) {
      cur.explanation = `${cur.explanation} ${unmark(line)}`.trim();
      cur.end = i;
      continue;
    }
    // Prose after a finished item: the next question (or the closing text).
    close();
  }
  close();
  return { lines, items };
}

/**
 * Finds a lettered quiz in a reply. Returns null when the reply isn't one (fewer than two
 * answered questions, so a single worked multiple-choice example stays text). While the
 * reply streams, a quiz in progress returns `quiz: null` so its answers aren't shown early.
 */
export function splitTextQuiz(text: string, streaming = false): TextQuizSplit | null {
  const { lines, items } = quizItems(text);
  if (!items.length) return null;

  const key = answerKey(text);
  const built = items
    .filter((it) => it.question && it.options.length >= 2)
    .map((it, n) => finishQuestion(it.question, it.options, resolveAnswer(it.answer || key.get(n + 1) || "", it.options), it.explanation));
  const ready = built.filter((q): q is QuizQuestion => q !== null);
  if (streaming || ready.length < 2) {
    // A quiz still being written (or waiting for its answer key) shows a placeholder, so
    // its answers aren't visible early.
    const inProgress = items.some((it) => it.options.length >= 2);
    if (streaming && inProgress) return { before: lines.slice(0, items[0].start).join("\n").trim(), quiz: null, after: "" };
    return null;
  }

  const first = items[0].start;
  const last = items[items.length - 1].end;
  let before = lines.slice(0, first);
  // A "### Quiz: Multiplication" heading right before the questions becomes the title.
  let title: string | undefined;
  const headIdx = before.findLastIndex((l) => l.trim());
  if (headIdx >= 0 && /^\s*(#{1,6}\s|\*\*[^*]+\*\*\s*$)/.test(before[headIdx])) {
    title = unmark(before[headIdx]).replace(/^quiz\s*[:-]\s*/i, "") || undefined;
    before = before.slice(0, headIdx);
  }
  const after = lines
    .slice(last + 1)
    .join("\n")
    .replace(ANSWER_KEY, "")
    .replace(/^\s*(?:-{3,}|\*{3,})\s*\n/, "")
    .trim();
  return { before: before.join("\n").trim(), quiz: { title, questions: ready }, after };
}

/**
 * A question made playable: duplicate options merged, arithmetic answered exactly (the
 * model's own answer to "What is 7 x 6?" is not trusted), null when no answer is known.
 */
export function finishQuestion(question: string, rawOptions: string[], answers: number[], explanation?: string): QuizQuestion | null {
  const options: string[] = [];
  const map = rawOptions.map((o) => {
    const i = options.findIndex((x) => x.toLowerCase() === o.toLowerCase());
    if (i >= 0) return i;
    options.push(o);
    return options.length - 1;
  });
  let picked = [...new Set(answers.map((a) => map[a]).filter((a) => a !== undefined))].sort((a, b) => a - b);
  const exact = solveArithmetic(question);
  if (exact !== null) {
    const hit = options.findIndex((o) => optionNumber(o) === exact);
    if (hit >= 0) picked = [hit];
    else {
      // No option is right: put the right value in place of the last option.
      options[options.length - 1] = formatNumber(exact);
      picked = [options.length - 1];
    }
    // The model's explanation may be wrong too; state the fact.
    if (hit < 0 || !explanation || !explanation.includes(formatNumber(exact))) explanation = `${question.replace(/\?$/, "")} = ${formatNumber(exact)}.`.replace(/^what(?:'s| is)\s+/i, "");
  }
  if (options.length < 2 || !picked.length) return null;
  return { question, options, answers: picked, explanation: explanation || undefined };
}

const formatNumber = (n: number) => String(Number(n.toFixed(6)));
const optionNumber = (o: string): number | null => {
  const m = unmark(o).replace(/,/g, "").match(/^[^\d-]*(-?\d+(?:\.\d+)?)\s*$/);
  return m ? Number(m[1]) : null;
};

/**
 * The value of a plain arithmetic question ("What is 7 x 6?", "12 ÷ 4 =", "What's 3 + 4 × 2?"),
 * or null. A small recursive-descent parser: + - × ÷ * / x and parentheses, no eval.
 */
export function solveArithmetic(question: string): number | null {
  const m = unmark(question)
    .toLowerCase()
    .match(/^(?:what(?:'s| is)|calculate|compute|solve)?\s*([\d\s.,+\-−x×*·\/÷()]+?)\s*(?:=\s*)?\??$/);
  if (!m || !/\d\s*[+\-−x×*·\/÷]\s*\(?\d/.test(m[1])) return null;
  const src = m[1].replace(/,/g, "").replace(/[x×·]/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/\s+/g, "");
  let i = 0;
  const num = (): number => {
    if (src[i] === "(") {
      i++;
      const v = expr();
      if (src[i++] !== ")") throw new Error("paren");
      return v;
    }
    if (src[i] === "-") {
      i++;
      return -num();
    }
    const n = src.slice(i).match(/^\d+(?:\.\d+)?/);
    if (!n) throw new Error("number");
    i += n[0].length;
    return Number(n[0]);
  };
  const term = (): number => {
    let v = num();
    while (src[i] === "*" || src[i] === "/") {
      const op = src[i++];
      const r = num();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (src[i] === "+" || src[i] === "-") {
      const op = src[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  try {
    const v = expr();
    return i === src.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/*
 * Answer key. When the model writes questions but leaves out (or garbles) the answers, a
 * second short request asks it to answer each one; the key is kept at the end of the reply
 * as an HTML comment (markdown does not render it) and read back here.
 */
const ANSWER_KEY = /\n*<!--\s*answer-key:([^>]*)-->\s*/i;

/** The key in a reply: question number -> letter. */
export function answerKey(text: string): Map<number, string> {
  const m = text.match(ANSWER_KEY);
  const out = new Map<number, string>();
  for (const [, n, l] of (m?.[1] ?? "").matchAll(/(\d+)\s*=\s*([A-Ha-h])/g)) out.set(Number(n), l.toUpperCase());
  return out;
}

/** The questions of a finished reply that still have no answer (numbered as in the quiz), or []. */
export function unansweredQuestions(text: string): { n: number; question: string; options: string[] }[] {
  if (ANSWER_KEY.test(text)) return [];
  const playable = quizItems(text).items.filter((it) => it.question && it.options.length >= 2);
  if (playable.length < 2) return [];
  // Numbered like the quiz; the ones finishQuestion can't answer on its own are asked about.
  return playable
    .map((it, k) => ({ n: k + 1, question: it.question, options: it.options, answer: it.answer }))
    // Two or more distinct options (finishQuestion drops the rest), and no answer of its own.
    .filter((it) => new Set(it.options.map((o) => o.trim().toLowerCase())).size >= 2)
    .filter((it) => !finishQuestion(it.question, it.options, resolveAnswer(it.answer, it.options)))
    .map(({ n, question, options }) => ({ n, question, options }));
}

/** The prompt for the answer key. */
export function answerKeyPrompt(qs: { n: number; question: string; options: string[] }[]): string {
  return [
    "Answer each multiple-choice question. Think carefully, then reply with one line per question in the form `3 = B` (question number, equals sign, letter of the correct option) and nothing else.",
    "",
    ...qs.map((q) => [`${q.n}. ${q.question}`, ...q.options.map((o, i) => `${String.fromCharCode(65 + i)}) ${o}`)].join("\n")),
  ].join("\n\n");
}

/** The model's key reply as the comment kept in the message ("" when it gave nothing usable). */
export function answerKeyComment(reply: string, qs: { n: number; options: string[] }[]): string {
  const pairs = [...reply.matchAll(/(\d+)\s*[=.):\-]\s*\(?([A-Ha-h])\b/g)]
    .map(([, n, l]) => [Number(n), l.toUpperCase()] as const)
    .filter(([n, l]) => {
      const q = qs.find((x) => x.n === n);
      return q && l.charCodeAt(0) - 65 < q.options.length;
    });
  return pairs.length ? `\n\n<!-- answer-key: ${pairs.map(([n, l]) => `${n}=${l}`).join(" ")} -->` : "";
}

const FRONT = /^\s*(?:[-*]\s+)?(?:\*\*)?(?:front|term|q|question)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+?)\s*$/i;
const BACK = /^\s*(?:[-*]\s+)?(?:\*\*)?(?:back|definition|meaning|a|answer)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+?)\s*$/i;

/** Flashcards written as "Front: ... / Back: ..." pairs (at least three), with the text around them. */
export function splitTextFlashcards(text: string, streaming = false): { before: string; cards: Flashcards | null; after: string } | null {
  const lines = text.split("\n");
  const cards: Flashcard[] = [];
  let first = -1;
  let last = -1;
  let front: { text: string; at: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(FRONT);
    const b = lines[i].match(BACK);
    if (f && !(front && b)) front = { text: unmark(f[1]), at: i };
    else if (b && front) {
      cards.push({ front: front.text, back: unmark(b[1]) });
      if (first < 0) first = front.at;
      last = i;
      front = null;
    }
  }
  if (cards.length < 3) {
    if (streaming && cards.length) return { before: lines.slice(0, first).join("\n").trim(), cards: null, after: "" };
    return null;
  }
  let before = lines.slice(0, first);
  let title: string | undefined;
  const headIdx = before.findLastIndex((l) => l.trim());
  if (headIdx >= 0 && /^\s*(#{1,6}\s|\*\*[^*]+\*\*\s*$)/.test(before[headIdx]) && !/^\s*(?:\*\*)?(card|\d)/i.test(unmark(before[headIdx]))) {
    title = unmark(before[headIdx]).replace(/^flash ?cards?\s*[:-]\s*/i, "") || undefined;
    before = before.slice(0, headIdx);
  }
  // Drop "Card 1" / "1." labels that sat between cards.
  const strip = (s: string) => s.replace(/^\s*(?:\*\*)?(?:card\s*\d+|\d+[.)])(?:\*\*)?:?\s*$/gim, "").trim();
  return {
    before: strip(before.join("\n")),
    cards: streaming ? null : { title, cards },
    after: lines.slice(last + 1).join("\n").trim(),
  };
}
