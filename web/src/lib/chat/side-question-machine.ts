/**
 * A side question's lifecycle (docs/product/code.md#side-questions-in-code; web/AGENTS.md "Lifecycles are state machines"):
 * the panel is closed, open for a question (maybe with a quoted part of a reply), asking (the answer streaming in),
 * answered, or failed. `attempt` ties streamed text and the end of a request to the question that started it, so
 * a late answer to an earlier question, or after the panel closed, is dropped.
 */
import { translator } from "@/lib/i18n/core";
export type SideQuestion =
  | { status: "closed" }
  | { status: "open"; quote: string }
  | { status: "asking"; attempt: number; quote: string; question: string; answer: string }
  | { status: "answered"; quote: string; question: string; answer: string; stopped: boolean }
  | { status: "failed"; quote: string; question: string; error: string };

export type SideEvent =
  | { type: "open"; quote: string }
  | { type: "ask"; attempt: number; question: string }
  | { type: "delta"; attempt: number; text: string }
  | { type: "done"; attempt: number }
  | { type: "fail"; attempt: number; error: string }
  | { type: "stop" }
  /** Another question in the same panel: keeps the quote. */
  | { type: "again" }
  | { type: "close" };

export const closedSide: SideQuestion = { status: "closed" };

export function sideTransition(s: SideQuestion, e: SideEvent): SideQuestion {
  const t = translator("chat");
  switch (e.type) {
    case "open":
      // Opening from a new selection replaces whatever was there; a running answer is abandoned (its attempt is stale).
      return { status: "open", quote: e.quote };
    case "close":
      return s.status === "closed" ? s : closedSide;
    case "ask":
      if (s.status === "closed" || s.status === "asking" || !e.question.trim()) return s;
      return { status: "asking", attempt: e.attempt, quote: s.quote, question: e.question.trim(), answer: "" };
    case "delta":
      return s.status === "asking" && s.attempt === e.attempt ? { ...s, answer: s.answer + e.text } : s;
    case "done":
      if (s.status !== "asking" || s.attempt !== e.attempt) return s;
      return s.answer.trim()
        ? { status: "answered", quote: s.quote, question: s.question, answer: s.answer, stopped: false }
        : { status: "failed", quote: s.quote, question: s.question, error: t("sideQuestionPanel.empty") };
    case "fail":
      return s.status === "asking" && s.attempt === e.attempt ? { status: "failed", quote: s.quote, question: s.question, error: e.error } : s;
    case "stop":
      if (s.status !== "asking") return s;
      return s.answer ? { status: "answered", quote: s.quote, question: s.question, answer: s.answer, stopped: true } : { status: "open", quote: s.quote };
    case "again":
      return s.status === "answered" || s.status === "failed" ? { status: "open", quote: s.quote } : s;
  }
}

export const sideOpen = (s: SideQuestion) => s.status !== "closed";
export const sideBusy = (s: SideQuestion) => s.status === "asking";
/** The question box shows while there is nothing asked yet (or after "Ask another"). */
export const sideComposing = (s: SideQuestion) => s.status === "open";
export const sideAttempt = (s: SideQuestion) => (s.status === "asking" ? s.attempt : null);
