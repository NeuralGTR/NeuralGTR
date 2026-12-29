/** What a style selector may follow: the symbols and emoji that have a text and a picture form. */
const SYMBOL = "\\u00a9\\u00ae\\u203c\\u2049\\u2100-\\u27bf\\u2900-\\u2bff\\u3030\\u303d\\u3297\\u3299\\u{1f000}-\\u{1faff}";
/** What a joiner may stand between: letters and emoji after the Latin ones, but no other joiner. */
const JOINED = "\\u0300-\\u200b\\u200e-\\u{10ffff}";

/** What the wide space of Chinese and Japanese may stand beside. */
const WIDE = "\\u2e80-\\u2fff\\u3001-\\u9fff\\uac00-\\ud7a3\\uf900-\\ufaff\\uff01-\\uff60";

/**
 * Characters that move the cursor, turn the writing direction round or can't be seen, which could make a call look like
 * another one, and the spaces that look like the usual one and aren't. The joiners and style selectors that scripts and
 * emoji need stay where they do something.
 */
const UNSEEN = new RegExp(
  [
    "[\\x00-\\x08\\x0b-\\x1f\\x7f-\\xa0\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u1680\\u180e\\u2000-\\u200b\\u200e\\u200f\\u2028-\\u202f\\u205f-\\u206f\\u2800\\u3164\\ufe00-\\ufe0d\\ufeff\\uffa0\\ufff0-\\ufffb\\u{1d173}-\\u{1d17a}\\u{e0000}-\\u{e0fff}]",
    `(?<![${SYMBOL}])[\\ufe0e\\ufe0f](?!\\u20e3)`,
    "(?<![\\u1820-\\u18aa])[\\u180b-\\u180d\\u180f]",
    `(?<![${WIDE}])\\u3000(?![${WIDE}])`,
    `(?<![${JOINED}])[\\u200c\\u200d]`,
    `[\\u200c\\u200d](?![${JOINED}])`,
  ].join("|"),
  "gu",
);

/** Text as the user is asked about it: line breaks and tabs stay, what can't be seen is written out as its code (`<U+202E>`). */
export const visible = (text: string): string => text.replace(UNSEEN, (c) => `<U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}>`);

/** Whether lines end in different ways in these texts, so that a diff has to say which way each one does. */
export const mixedReturns = (...texts: string[]): boolean =>
  texts.some((t) => t.endsWith("\r")) || (texts.some((t) => t.includes("\r\n")) && texts.some((t) => /(?<!\r)\n/.test(t)));

/** One line of a file or a diff, the same way; the return that every line of a Windows file ends with is left out, unless `returns`. */
export const visibleLine = (line: string, returns = false): string => visible(returns ? line : line.replace(/\r$/, ""));
