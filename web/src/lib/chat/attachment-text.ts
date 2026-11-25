/**
 * A user message as the app sends it (`messageText` in lib/chat/attachments.ts): the attached
 * documents as `<attachment name="…">…</attachment>` blocks first, then what the user typed.
 * The server needs the two apart: links and search queries come only from what the user typed
 * (a chat export full of shared links is not a request to read them), and the documents must
 * stay in the message when search results or linked pages are added.
 */

const OPEN = "<attachment name=";
const CLOSE = "</attachment>";

export interface SplitMessage {
  /** The attachment blocks, as sent ("" when none). */
  files: string;
  /** What the user typed. */
  typed: string;
}

/**
 * Splits at the last closing tag, so a document that itself contains the tag text stays whole
 * (the typed text always comes after every document).
 */
export function splitMessage(text: string): SplitMessage {
  if (!text.startsWith(OPEN)) return { files: "", typed: text };
  const end = text.lastIndexOf(CLOSE);
  if (end < 0) return { files: "", typed: text };
  return { files: text.slice(0, end + CLOSE.length), typed: text.slice(end + CLOSE.length).trim() };
}

/** The documents followed by new text: the message the model gets once sources are added. */
export const joinMessage = (files: string, text: string) => [files, text].filter(Boolean).join("\n\n");
