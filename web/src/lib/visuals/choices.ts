/**
 * Questions with clickable answers (docs/product/web.md#questions). When GTR needs the user to pick
 * before it goes on (which option, what level, what format), it writes a ```choices block:
 *
 *   {"question": "Which city?", "options": ["Paris", {"label": "Rome", "description": "..."}], "multi": false}
 *
 * The chat draws it as buttons; picking one (or ticking several, then Send) sends the pick as the
 * user's next message, so the model reads a plain answer. "Something else" lets them type their own.
 * Parsing is pure and tested; choices-block.tsx draws it, and the chat view sends the answer
 * through `onChoice`.
 */
import { translator } from "@/lib/i18n/core";
export interface Choice {
  label: string;
  description?: string;
}

export interface Choices {
  question: string;
  options: Choice[];
  /** Several options may be picked (then a Send button). */
  multi: boolean;
  /** Offer "Something else" with a text box (default true). */
  other: boolean;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const MAX_OPTIONS = 12;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "");

export function parseChoices(source: string): Parsed<Choices> {
  const t = translator("chat");
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return { ok: false, error: t("choicesBlock.errors.unreadable") };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: t("choicesBlock.errors.unreadable") };
  const r = raw as Record<string, unknown>;
  const question = str(r.question ?? r.title ?? r.prompt, 300);
  const list = Array.isArray(r.options) ? r.options : Array.isArray(r.choices) ? r.choices : [];
  const seen = new Set<string>();
  const options: Choice[] = [];
  for (const o of list) {
    const obj = o && typeof o === "object" ? (o as Record<string, unknown>) : null;
    const label = obj ? str(obj.label ?? obj.text ?? obj.title, 120) : str(o, 120);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    const description = obj ? str(obj.description ?? obj.detail, 240) : "";
    options.push(description ? { label, description } : { label });
    if (options.length === MAX_OPTIONS) break;
  }
  if (options.length < 2) return { ok: false, error: t("choicesBlock.errors.tooFew") };
  return { ok: true, value: { question, options, multi: r.multi === true || r.multiple === true, other: r.other !== false } };
}

/**
 * A question to the user written as a one-question ```quiz block with "multi" (a key only ```choices has) becomes the
 * ```choices block it was meant to be: some models mix the two formats (Gemma 4, probed 2026-11-26), and a quiz would
 * mark one of the user's own options "correct". Quizzes without "multi" are left alone.
 */
export function quizQuestionAsChoices(text: string): string {
  if (!text.includes("```quiz")) return text;
  return text.replace(/```quiz[^\n]*\n([\s\S]*?)```/g, (whole, body: string) => {
    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch {
      return whole;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return whole;
    const r = raw as Record<string, unknown>;
    const qs = Array.isArray(r.questions) ? r.questions : [];
    const q = qs.length === 1 && qs[0] && typeof qs[0] === "object" ? (qs[0] as Record<string, unknown>) : null;
    if (typeof r.multi !== "boolean" || !q) return whole;
    const choices = { question: q.question ?? r.title, options: q.options ?? q.choices, multi: r.multi };
    return parseChoices(JSON.stringify(choices)).ok ? `\`\`\`choices\n${JSON.stringify(choices)}\n\`\`\`` : whole;
  });
}

/** The message a pick sends: the label, or several joined into one line. */
export function answerText(picked: string[], other = ""): string {
  const all = [...picked, other.trim()].filter(Boolean);
  if (all.length <= 1) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

/**
 * Whether `message` is the user's pick from the ```choices question in `reply` (the assistant's
 * last reply): one option's label, or several as `answerText` joins them. Auto search skips these;
 * an answer typed under "Something else" is left to the search planner.
 */
export function answersChoices(message: string, reply: string): boolean {
  const block = quizQuestionAsChoices(reply).match(/```choices[^\n]*\n([\s\S]*?)```/);
  if (!block) return false;
  const parsed = parseChoices(block[1]);
  if (!parsed.ok) return false;
  const labels = new Set(parsed.value.options.map((o) => o.label.toLowerCase()));
  const text = message.trim().toLowerCase();
  if (labels.has(text)) return true;
  const parts = text.split(/, | and /);
  return parts.length > 1 && parts.every((p) => labels.has(p.trim()));
}

const handlers = new Set<(text: string) => void>();

/** Sends `text` as the user's reply, through the chat view's handler (`onChoice`). */
export function sendChoice(text: string) {
  const t = text.trim();
  if (t) handlers.forEach((h) => h(t));
}

/** The chat view listens here for picked answers; returns the unsubscribe. */
export function onChoice(handler: (text: string) => void): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}
