/** Links the user pasted into a message: GTR reads those pages before answering. */

import { checkUrl } from "./url-guard";

/** Pages read per message at most. */
export const MAX_LINKS = 3;

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/**
 * The http(s) URLs in `text`, in order, deduped, without trailing punctuation (or a
 * closing bracket the URL did not open), and only those the SSRF guard allows.
 */
export function extractLinks(text: string, max = MAX_LINKS): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0].replace(/[.,;:!?*_~]+$/, "");
    for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]]) {
      while (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1);
    }
    url = url.replace(/[.,;:!?*_~]+$/, "");
    if (!checkUrl(url) || out.includes(url)) continue;
    out.push(url);
    if (out.length === max) break;
  }
  return out;
}

/**
 * What GTR reads of a long page: its opening (what the page is about, for "summarize
 * this") plus the passages that match the question, within `budget` characters.
 */
export function pageExcerpt(text: string, budget: number, pick: (rest: string, budget: number) => string): string {
  if (text.length <= budget) return text;
  const cut = text.lastIndexOf("\n", Math.floor(budget * 0.4));
  const lead = text.slice(0, cut > budget * 0.2 ? cut : Math.floor(budget * 0.4));
  const rest = pick(text.slice(lead.length), budget - lead.length);
  return rest ? `${lead.trim()} … ${rest}` : lead.trim();
}
