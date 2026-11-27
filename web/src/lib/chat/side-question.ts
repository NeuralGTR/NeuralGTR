import type { OutgoingMessage } from "@/lib/chat/api-client";

/**
 * Asking about part of a reply and side questions (docs/product/web.md#ask-about-part-of-a-reply): the quote that
 * goes into the message box, the long-message fold, and what a side question sends. A side question is answered
 * with the chat as context but is never added to it.
 */

/** Longest quote taken from a selection; past it the quote ends with "…". */
export const MAX_QUOTE_CHARS = 1500;

/** A selection as a Markdown quote ("> line" each line), followed by an empty line for the user's own words. */
export function quoteBlock(selected: string): string {
  const text = selected.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return "";
  const cut = text.length > MAX_QUOTE_CHARS ? `${text.slice(0, MAX_QUOTE_CHARS).trimEnd()}…` : text;
  return `${cut
    .split("\n")
    .map((l) => (l ? `> ${l}` : ">"))
    .join("\n")}\n\n`;
}

/**
 * A message split into Markdown quotes ("> …" lines, as `quoteBlock` writes them) and the user's own words, in
 * order, each run without its "> ". Your messages show the quotes as quotes; the server takes search decisions and
 * links only from your own words (`ownWords`), since a quoted reply is what you ask about, not what you ask.
 */
export function quoteParts(text: string): { quote: boolean; text: string }[] {
  const parts: { quote: boolean; text: string }[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const quote = /^ {0,3}>/.test(line);
    const body = quote ? line.replace(/^ {0,3}> ?/, "") : line;
    const prev = parts.at(-1);
    if (prev?.quote === quote) prev.text += `\n${body}`;
    else parts.push({ quote, text: body });
  }
  return parts.map((p) => ({ quote: p.quote, text: p.text.trim() })).filter((p) => p.text);
}

/** What the user wrote themself, without the parts they quoted ("" for a message that is only a quote). */
export const ownWords = (text: string) =>
  quoteParts(text)
    .filter((p) => !p.quote)
    .map((p) => p.text)
    .join("\n\n");

/** What a message that is only a quote asks, added to it where it's sent and shown in the chat. */
export const BARE_QUOTE_ASK = "Explain this part.";

/**
 * A message as sent from the box: one that is only a quote (Ask about this, then Enter) gets `BARE_QUOTE_ASK` under
 * it, the way other chat apps read it. Without words of its own, models answered something off to the side (probed
 * 2026-11-27: "The user's local time is 13:21."). Anything else is sent as typed.
 */
export function withQuestion(text: string): string {
  const parts = quoteParts(text);
  return parts.length && parts.every((p) => p.quote) ? `${text.trimEnd()}\n\n${BARE_QUOTE_ASK}` : text;
}

/** Your own messages fold past this many characters or lines (a pasted document, a log). */
export const LONG_MESSAGE_CHARS = 1200;
export const LONG_MESSAGE_LINES = 16;

export function isLongMessage(text: string): boolean {
  if (text.length > LONG_MESSAGE_CHARS) return true;
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text[i] === "\n" && ++lines > LONG_MESSAGE_LINES) return true;
  return false;
}

/** A side answer is short; past this it ends with the usual "stopped at the max length". */
export const SIDE_MAX_TOKENS = 1500;

/** What a side question is about: a chat's messages, or a Code session as messages (lib/agent/transcript.ts). */
export type SideHistory = readonly { role: string; content: string }[];

/** How much of the chat a side question sends: the latest messages, newest first, until this many characters. */
const SIDE_CONTEXT_CHARS = 24_000;
const SIDE_MESSAGE_CHARS = 6_000;

export const SIDE_QUESTION_PROMPT =
  "The user is asking a side question about the conversation above, in a separate panel. Answer only that question, briefly and directly. Your answer isn't added to the conversation.";

/**
 * The messages for a side question: the system prompt, the chat's latest text messages (each cut to a length, the
 * oldest dropped past a total), then the question with the quoted part of a reply above it.
 */
export function sideQuestionMessages(system: string, history: SideHistory, quote: string, question: string): OutgoingMessage[] {
  const picked: OutgoingMessage[] = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if ((m.role !== "user" && m.role !== "assistant") || !m.content.trim()) continue;
    const content = m.content.length > SIDE_MESSAGE_CHARS ? `${m.content.slice(0, SIDE_MESSAGE_CHARS)}…` : m.content;
    if (used + content.length > SIDE_CONTEXT_CHARS && picked.length) break;
    used += content.length;
    picked.unshift({ role: m.role === "user" ? "user" : "assistant", content });
  }
  const ask = `${quote ? quoteBlock(quote) : ""}${question.trim()}`;
  // Strict chat templates (Mistral's, Gemma's) refuse two user turns in a row, so a chat that ends on the user's
  // message (a reply still being written) gets the question added to it.
  const last = picked.at(-1);
  if (last?.role === "user") picked[picked.length - 1] = { role: "user", content: `${last.content}\n\nSide question: ${ask}` };
  else picked.push({ role: "user", content: ask });
  return [{ role: "system", content: `${system}\n\n${SIDE_QUESTION_PROMPT}` }, ...picked];
}
