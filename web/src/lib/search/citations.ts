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
