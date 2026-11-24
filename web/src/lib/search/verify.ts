/**
 * Checks a search answer's figures against the sources it cites.
 *
 * The server records the numbers in the text the model saw for each source (`SearchSource.figures`:
 * title, snippet and excerpts). After the reply, each sentence's figures are looked up in the
 * figures of the sources that sentence cites. A figure none of them has (allowing for rounding) is
 * "unverified": v6 answered India's GDP with "$3.92 trillion … [3]" and "around 18th [5]" when
 * source 3 said $4.06T and source 5 said sixth. The check flags; it can't stop such answers.
 */

import type { SearchSource } from "@/types/chat";

/** Most figures kept per source (a long table can hold hundreds). */
const MAX_FIGURES = 300;

const ORDINALS = [
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth",
  "nineteenth", "twentieth",
];
const ORDINAL_RE = new RegExp(`\\b(${ORDINALS.join("|")})\\b`, "gi");

// A number not glued to a word or another number: "4,060", "3.92", "7.0%", "18th"; not the "4" in "Q4".
const NUMBER_RE = /(?<![\w.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s?(%)|(st|nd|rd|th)\b)?(?![\w])/g;

interface Figure {
  /** As written in the text ("3.92", "7.0%", "18th"). */
  text: string;
  value: number;
  /** Decimal places written, for rounding ("4.1" matches a source's 4.06). */
  decimals: number;
  /** Worth checking in a reply: not a year, not a bare small count. */
  checkable: boolean;
}

function figures(text: string): Figure[] {
  const out: Figure[] = [];
  const words = text.replace(ORDINAL_RE, (w) => `${ORDINALS.indexOf(w.toLowerCase()) + 1}th`);
  for (const m of words.matchAll(NUMBER_RE)) {
    const [whole, int, frac = "", pct, ord] = m;
    const value = Number(`${int.replace(/,/g, "")}${frac ? `.${frac}` : ""}`);
    if (!Number.isFinite(value)) continue;
    const year = !frac && !pct && !ord && value >= 1900 && value <= 2100;
    out.push({ text: whole.trim(), value, decimals: frac.length, checkable: !year && (value >= 10 || !!frac || !!pct) });
  }
  return out;
}

/** The figures in the text a model saw for one source, as compact strings (stored with the source). */
export function sourceFigures(text: string): string[] {
  const seen = new Set<string>();
  for (const f of figures(text)) {
    seen.add(String(f.value));
    if (seen.size >= MAX_FIGURES) break;
  }
  return [...seen];
}

/** A reply figure matches a source figure when equal at the reply's precision (4.1 ~ 4.06, 4 ~ 4.0). */
const matches = (f: Figure, source: number) => source.toFixed(f.decimals) === f.value.toFixed(f.decimals);

const CITE_RE = /\[(\d{1,2})\](?![(:])/g;

/** Prose sentences, each with the citations that follow it (a "[3]" after the full stop belongs to it). */
function citedSentences(markdown: string): { text: string; cited: number[] }[] {
  const prose = markdown
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .filter((_, i) => i % 2 === 0)
    .join(" ")
    .replace(/^\s*(?:[-*+]|\d{1,2}[.)])\s+/gm, "");
  const parts = prose.split(/(?<=[.!?])\s+|\n+/).filter((p) => p.trim());
  const out: { text: string; cited: number[] }[] = [];
  for (const part of parts) {
    const lead = part.match(/^(?:\s*\[\d{1,2}\])+/)?.[0];
    if (lead && out.length) {
      out[out.length - 1].text += ` ${lead}`;
      const rest = part.slice(lead.length);
      if (rest.trim()) out.push({ text: rest, cited: [] });
    } else out.push({ text: part, cited: [] });
  }
  for (const s of out) s.cited = [...new Set([...s.text.matchAll(CITE_RE)].map((m) => Number(m[1])))];
  return out;
}

export interface UnverifiedFigure {
  /** The figure as the reply wrote it. */
  figure: string;
  /** The sources its sentence cites, none of which has it. */
  cited: number[];
}

/**
 * Figures in cited sentences that none of the cited sources contain. Sources without recorded
 * figures (chats saved before the check existed) are not checked.
 */
export function unverifiedFigures(markdown: string, sources: SearchSource[]): UnverifiedFigure[] {
  const byN = new Map(sources.filter((s) => s.figures).map((s) => [s.n, s.figures!.map(Number)]));
  if (!byN.size) return [];
  const out: UnverifiedFigure[] = [];
  const seen = new Set<string>();
  for (const s of citedSentences(markdown)) {
    const cited = s.cited.filter((n) => byN.has(n));
    if (!cited.length || cited.length < s.cited.length) continue;
    const known = cited.flatMap((n) => byN.get(n)!);
    for (const f of figures(s.text.replace(CITE_RE, " "))) {
      if (!f.checkable || known.some((v) => matches(f, v))) continue;
      const key = `${f.text}|${cited.join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ figure: f.text, cited });
    }
  }
  return out;
}
