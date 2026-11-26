import { MAX_QUOTE_CHARS } from "@/lib/chat/side-question";

/**
 * Commenting on selected code in a Code session (docs/product/desktop.md#commenting-on-code): lines selected in a
 * diff go into the message box as the file, the line numbers and the code, with room for your comment under it.
 */

/** Where selected code is: the file, and its first and last line in the file as it is now (when the diff knows them). */
export interface CodeSpot {
  path: string;
  lines: number[];
}

/** "line 12", "lines 12–14", or "" when no line number was selected (only removed lines, say). */
export function lineLabel(lines: readonly number[]): string {
  const known = lines.filter((n) => Number.isInteger(n) && n > 0);
  if (!known.length) return "";
  const from = Math.min(...known);
  const to = Math.max(...known);
  return from === to ? `line ${from}` : `lines ${from}–${to}`;
}

/** The selected code with its place, as Markdown: "`app.ts` lines 12–14:" and a fence long enough for the code. */
export function codeReference(spot: CodeSpot, code: string): string {
  const text = code.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  if (!text) return "";
  const cut = text.length > MAX_QUOTE_CHARS ? `${text.slice(0, MAX_QUOTE_CHARS).trimEnd()}\n…` : text;
  const longest = Math.max(2, ...[...cut.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const where = lineLabel(spot.lines);
  return `\`${spot.path}\`${where ? ` ${where}` : ""}:\n${fence}\n${cut}\n${fence}`;
}

/** What **Comment** puts in the message box: the reference, then an empty line for your words. */
export const codeCommentBlock = (spot: CodeSpot, code: string) => {
  const ref = codeReference(spot, code);
  return ref ? `${ref}\n\n` : "";
};
