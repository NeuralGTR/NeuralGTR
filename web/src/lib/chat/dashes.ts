/**
 * Em dashes in a reply's prose, rewritten as plain punctuation (docs/product/web.md#no-em-dashes). Models are asked not
 * to write them (lib/models/identity.ts), and models of every family still slip, so the shared reply reader
 * (lib/chat/sse.ts) passes the text through here as it streams.
 *
 * Only a dash that joins two pieces of text on one line changes: to ":" after a list item's, heading's or bold label, to
 * "-" in a range of numbers, else to ",". Code, a dash that stands alone (an empty table cell, "the em dash (—)"), one
 * that opens or ends a line (an attribution, speech cut off) and languages where the dash is ordinary grammar (Russian)
 * keep theirs.
 */

export interface DashState {
  /** The current line as the model wrote it, up to `held`. */
  line: string;
  /** The end of the text so far that may be the start of a dash between words: spaces, or the dash itself. */
  held: string;
  /** The fence that opened the code block being written ("```"), or "" outside one. */
  fence: string;
  /** The block is one the app shows as text (a quiz, a question), so its dashes change too. */
  shown: boolean;
}

export const newDashes = (): DashState => ({ line: "", held: "", fence: "", shown: false });

const FENCE = /^[\s>]*(`{3,}|~{3,})(.*)$/;
/** Blocks the app draws as text for the reader (docs/product/web.md#visual-answers): JSON, where these swaps are safe. */
const SHOWN_AS_TEXT = /^\s*(?:choices|quiz|flashcards|chart)\b/;
const BEFORE = /[\p{Script=Latin}\p{N})\]*_"'”’`%.!?,;:]$/u;
const AFTER = /^[\p{Script=Latin}\p{N}(\[*_"'“‘`$~]/u;
/** A line whose first dash follows its label: a list item, a heading, or a line that opens in bold. */
const LABEL = /^[\s>]*(?:(?:[-*+•]|\d+[.)])\s+|#{1,6}\s+|\*\*)[^:]{1,60}$/;

const inCode = (s: DashState) => (!!s.fence && !s.shown) || FENCE.test(s.line) || (s.line.match(/`/g)?.length ?? 0) % 2 === 1;

/** What the held spaces and dash become, now that the next character is known. */
function settle(s: DashState, next: string): string {
  const { line, held } = s;
  if (!held.includes("—") || inCode(s) || !BEFORE.test(line) || !AFTER.test(next)) return held;
  if (/\d$/.test(line) && /^\d/.test(next)) return "-";
  if (/[.!?,;:]$/.test(line)) return " ";
  return LABEL.test(line) && !line.includes("—") ? ": " : ", ";
}

/** Moves past a finished line, opening or closing a code block. */
function endLine(s: DashState): DashState {
  const m = FENCE.exec(s.line);
  if (m && !s.fence) return { line: "", held: "", fence: m[1], shown: SHOWN_AS_TEXT.test(m[2]) };
  if (m && m[1].startsWith(s.fence) && !m[2].trim()) return newDashes();
  return { ...s, line: "", held: "" };
}

/** Rewrites one piece of reply text; what can't be decided yet stays in the state. */
export function pushDashes(state: DashState, piece: string): { state: DashState; text: string } {
  let s = state;
  let text = "";
  // Runs of plain text, of spaces and dashes, and line ends.
  for (const part of piece.match(/\n|[ \t—]+|[^\n \t—]+/g) ?? []) {
    if (part === "\n") {
      text += s.held + part;
      s = endLine({ ...s, line: s.line + s.held });
    } else if (/^[ \t—]/.test(part)) {
      s = { ...s, held: s.held + part };
    } else {
      text += settle(s, part) + part;
      s = { ...s, line: s.line + s.held + part, held: "" };
    }
  }
  return { state: s, text };
}

/** A whole text at once (a reply that didn't stream). */
export function plainDashes(text: string): string {
  const r = pushDashes(newDashes(), text);
  return r.text + r.state.held;
}
