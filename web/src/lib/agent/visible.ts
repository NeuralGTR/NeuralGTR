/**
 * Characters that move the cursor, turn the writing direction round or can't be seen, which could make a call look like
 * another one. The joiners that scripts and emoji need (U+200C, U+200D) stay.
 */
const UNSEEN = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;

/** Text as the user is asked about it: line breaks and tabs stay, what can't be seen is written out as its code (`<U+202E>`). */
export const visible = (text: string): string =>
  text.replace(/\r\n/g, "\n").replace(UNSEEN, (c) => `<U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}>`);

/** One line of a file or a diff, the same way; the return a Windows line ends with isn't part of it. */
export const visibleLine = (line: string): string => visible(line.replace(/\r$/, ""));
