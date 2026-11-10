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
