/** Turns the model's [n] citations into markdown links to the sources. */

import type { SearchSource } from "@/types/chat";

export function linkCitations(markdown: string, sources: SearchSource[]): string {
  if (!sources.length) return markdown;
  const byN = new Map(sources.map((s) => [s.n, s.url]));
  // Leave fenced and inline code alone.
  return markdown
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/\[(\d{1,2})\](?![(:[])/g, (m, n: string) => {
            const url = byN.get(Number(n));
            return url ? `[[${n}]](${url})` : m;
          }),
    )
    .join("");
}

/**
 * The reply without its [n] citations (Settings → Tools → Citation numbers off, the default): clean to read and
 * to copy. Only numbers of the given sources go, with the space before them and runs like "[3], [4]" or "[3][4]";
 * other brackets and code stay as they are.
 */
export function stripCitations(markdown: string, sources: SearchSource[]): string {
  if (!sources.length) return markdown;
  const known = new Set(sources.map((s) => s.n));
  return markdown
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/[ \t]*\[(\d{1,2})\](?:[ \t]*,?[ \t]*\[(\d{1,2})\])*(?![(:[])/g, (m) =>
            [...m.matchAll(/\[(\d{1,2})\]/g)].every((x) => known.has(Number(x[1]))) ? "" : m,
          ),
    )
    .join("");
}

/** The [n] numbers a reply cites, in the order it first cites them (code left out). */
export function citedNumbers(markdown: string): number[] {
  const seen: number[] = [];
  const prose = markdown.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).filter((_, i) => i % 2 === 0).join(" ");
  for (const m of prose.matchAll(/\[(\d{1,2})\](?![(:])/g)) {
    const n = Number(m[1]);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

/**
 * The sources to list under a reply, so every claim can be checked: the ones it cites first
 * (in citation order, marked cited), then the rest it was given. A reply with no [n] at all
 * still lists every source it was written from.
 */
export function sourcesForReply(markdown: string, sources: SearchSource[]): (SearchSource & { cited: boolean })[] {
  const byN = new Map(sources.map((s) => [s.n, s]));
  const cited = citedNumbers(markdown).filter((n) => byN.has(n));
  return [
    ...cited.map((n) => ({ ...byN.get(n)!, cited: true })),
    ...sources.filter((s) => !cited.includes(s.n)).map((s) => ({ ...s, cited: false })),
  ];
}
