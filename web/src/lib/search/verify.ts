/**
 * Checks a search answer's figures against the sources it cites.
 *
 * The server records the numbers in the text the model saw for each source (`SearchSource.figures`:
 * title, snippet and excerpts). After the reply, each sentence's figures are looked up in the
 * figures of the sources that sentence cites. A figure none of them has (allowing for rounding) is
 * "unverified": v6 answered India's GDP with "$3.92 trillion … [3]" and "around 18th [5]" when
 * source 3 said $4.06T and source 5 said sixth. The check flags; it can't stop such answers.
 *
 * Names get the same check (`SearchSource.names`): a capitalised name in a cited sentence that
 * none of its sources mention ("founded by Ada Brisk [2]" when page 2 names someone else) is
 * flagged. And a list that names the same item twice is flagged (v6 listed Walmart and eBay twice
 * under "single founder companies"). None of this can tell whether an item meets the question's
 * condition; that needs the model's own reading of the sources (v8 trains it).
 */

import { textLanguage, type RuleLanguage } from "@/lib/text-languages";
import type { SearchSource } from "@/types/chat";

/** Most figures kept per source (a long table can hold hundreds). */
const MAX_FIGURES = 300;
/** Most names kept per source. */
const MAX_NAMES = 400;

/** Ordinal words in each language the rules cover (lib/text-languages.ts): position i is the number i + 1. */
const ORDINAL_WORDS: Record<RuleLanguage, string[]> = {
  en: [
    "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
    "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth",
    "nineteenth", "twentieth",
  ],
  es: ["primero|primera|primer", "segundo|segunda", "tercero|tercera|tercer", "cuarto|cuarta", "quinto|quinta", "sexto|sexta", "séptimo|séptima", "octavo|octava", "noveno|novena", "décimo|décima"],
  pt: ["primeiro|primeira", "segundo|segunda", "terceiro|terceira", "quarto|quarta", "quinto|quinta", "sexto|sexta", "sétimo|sétima", "oitavo|oitava", "nono|nona", "décimo|décima"],
  fr: ["premier|première", "deuxième|seconde", "troisième", "quatrième", "cinquième", "sixième", "septième", "huitième", "neuvième", "dixième"],
  de: ["erste", "zweite", "dritte", "vierte", "fünfte", "sechste", "siebte", "achte", "neunte", "zehnte"].map((w) =>
    ["", "r", "n", "s", "m"].map((end) => w + end).join("|"),
  ),
  it: ["primo|prima", "secondo|seconda", "terzo|terza", "quarto|quarta", "quinto|quinta", "sesto|sesta", "settimo|settima", "ottavo|ottava", "nono|nona", "decimo|decima"],
};
// "segundo" is also Spanish for "second" (time) and "quarto" Portuguese for "room": a figure only counts when a
// cited source has it, so a misread word can at worst leave a figure unflagged.
const ORDINAL_VALUE = new Map(
  Object.values(ORDINAL_WORDS).flatMap((words) => words.flatMap((forms, i) => forms.split("|").map((w) => [w, i + 1] as const))),
);
const ORDINAL_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${[...ORDINAL_VALUE.keys()].join("|")})(?![\\p{L}\\p{N}])`, "giu");

// A number not glued to a word or another number: "4,060", "3.92", "7.0%", "18th" (and "18º", "18e", "18ème");
// not the "4" in "Q4".
const NUMBER_RE = /(?<![\w.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s?(%)|(st|nd|rd|th|er|re|ère|ème|e|º|ª)(?![\p{L}\p{N}]))?(?![\w])/gu;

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
  const words = text.replace(ORDINAL_RE, (w) => `${ORDINAL_VALUE.get(w.toLowerCase())}th`);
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

// A capitalised word ("Walton", "eBay", "IMF", "Zürich"), with any possessive dropped.
const NAME_RE = /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}\p{M}]*|\p{Ll}\p{Lu}[\p{L}\p{M}]*)(?:['’]s)?(?![\p{L}\p{N}])/gu;

/** A word as names are compared: lowercase, accents dropped ("Zürich" and "zurich" match). */
const nameKey = (w: string) => w.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const words = (list: string) => new Set(list.split(" ").map(nameKey));

// Capitalised for grammar, not because they're names: never checked. English always; another language's words only
// in text written in it (lib/text-languages.ts), so "Ela" or "Lei" stays a name in an English reply.
const COMMON: Record<RuleLanguage, ReadonlySet<string>> = {
  en: words(
    "a an the this that these those it its i we you he she they my our your their there here and or but so yet if " +
    "when while where which who what why how as at by for from in into of on to with without about after before " +
    "since until than then also however although because according based most some many all each both other " +
    "another every any no not yes one two three first second third last next new more less only just even still " +
    "other overall note notes today yesterday tomorrow monday tuesday wednesday thursday friday saturday sunday " +
    "january february march april may june july august september october november december founded source sources " +
    "results result answer summary conclusion overview key total ok sure",
  ),
  es: words(
    "el la los las un una unos unas lo este esta estos estas ese esa eso yo tú él ella nosotros ellos ellas mi su " +
    "y o pero si cuando donde según desde hasta entre sobre con sin para por en de del al que como también además " +
    "sin embargo aunque porque hoy ayer mañana lunes martes miércoles jueves viernes sábado domingo enero febrero " +
    "marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre fuente fuentes resumen conclusión",
  ),
  pt: words(
    "o os as um uma uns umas esse essa isso eu ele ela nós eles elas meu seu e ou mas se quando onde segundo até " +
    "sobre com sem para em do da dos das no na nos nas ao também além porém embora porque hoje ontem amanhã " +
    "segunda terça quarta quinta sexta sábado domingo janeiro fevereiro março maio junho julho setembro outubro " +
    "novembro dezembro fonte fontes resumo conclusão",
  ),
  fr: words(
    "le les une des ce cet cette ces je tu il elle nous vous ils elles mon son et ou mais si quand où selon " +
    "depuis jusqu entre avec sans pour par dans du au aux que comme aussi cependant bien puisque parce aujourd " +
    "hier demain lundi mardi mercredi jeudi vendredi samedi dimanche janvier février mars avril mai juin juillet " +
    "août septembre octobre novembre décembre source résumé conclusion",
  ),
  de: words(
    "der die das den dem des ein eine einen einem einer dieser diese dieses ich du er sie es wir ihr mein sein " +
    "und oder aber wenn als wo laut seit bis zwischen über mit ohne für von zu im in am auf auch jedoch obwohl " +
    "weil heute gestern morgen montag dienstag mittwoch donnerstag freitag samstag sonntag januar februar märz " +
    "mai juni juli oktober dezember quelle quellen zusammenfassung fazit insgesamt",
  ),
  it: words(
    "il lo gli i un uno una questo questa questi queste quello io lui lei noi loro mio suo e o ma se quando dove " +
    "secondo da fino tra fra su con senza per in di del della dei al alla che come anche però sebbene perché oggi " +
    "ieri domani lunedì martedì mercoledì giovedì venerdì sabato domenica gennaio febbraio marzo aprile maggio " +
    "giugno luglio agosto settembre ottobre novembre dicembre fonte fonti riepilogo conclusione",
  ),
};

/** The grammar words for a text: English, and its own language's when it reads as another one. */
function commonFor(text: string): (key: string) => boolean {
  const lang = textLanguage(text);
  return (k) => COMMON.en.has(k) || (!!lang && COMMON[lang].has(k));
}


/** The capitalised words in the text a model saw for one source, lowercased (stored with the source). */
export function sourceNames(text: string): string[] {
  const seen = new Set<string>();
  const common = commonFor(text);
  for (const m of text.matchAll(NAME_RE)) {
    const k = nameKey(m[1]);
    if (k.length < 2 || common(k)) continue;
    seen.add(k);
    if (seen.size >= MAX_NAMES) break;
  }
  return [...seen];
}

/**
 * Runs of capitalised words in a sentence ("Sam Walton", "Ela Vost"), skipping grammar words. A
 * single plain word at the start ("Despite", "Several") is skipped too, unless the sentence opens
 * in bold (a list item's name) or the word is capitalised inside ("eBay", "IMF").
 */
function nameRuns(text: string, boldLead: boolean, common: (key: string) => boolean, nouns: boolean): string[][] {
  const runs: { words: string[]; start: number }[] = [];
  let end = -1;
  for (const m of text.matchAll(NAME_RE)) {
    const w = m[1];
    const k = nameKey(w);
    const last = runs.at(-1);
    const joined = last?.words.length && /^[\s&-]*$/.test(text.slice(end, m.index));
    end = m.index + m[0].length;
    if (k.length < 2 || common(k)) {
      runs.push({ words: [], start: end });
      continue;
    }
    if (joined) last!.words.push(w);
    else runs.push({ words: [w], start: m.index });
  }
  return runs
    .filter(({ words, start }) => {
      if (!words.length) return false;
      const initial = !/[\p{L}\p{N}]/u.test(text.slice(0, start));
      const inner = /\p{Lu}/u.test(words[0].slice(1));
      // German capitalises every noun, so there a lone capitalised word is only a name when it says so itself.
      if (nouns) return words.length > 1 || inner || (initial && boldLead);
      return !initial || words.length > 1 || boldLead || inner;
    })
    .map((r) => r.words);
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
  /** The figure or name as the reply wrote it. */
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

/**
 * Names in cited sentences that none of the cited sources mention: each run of capitalised words
 * ("Sam Walton") with a word no cited source has. Sources without recorded names are not checked.
 */
export function unverifiedNames(markdown: string, sources: SearchSource[]): UnverifiedFigure[] {
  const byN = new Map(sources.filter((s) => s.names).map((s) => [s.n, s.names!]));
  if (!byN.size) return [];
  const out: UnverifiedFigure[] = [];
  const seen = new Set<string>();
  const common = commonFor(markdown);
  const nouns = textLanguage(markdown) === "de";
  for (const s of citedSentences(markdown)) {
    const cited = s.cited.filter((n) => byN.has(n));
    if (!cited.length || cited.length < s.cited.length) continue;
    const known = new Set(cited.flatMap((n) => byN.get(n)!));
    const text = s.text.replace(CITE_RE, " ");
    for (const run of nameRuns(text.replace(/\*\*|__/g, ""), /^\s*\*\*/.test(text), common, nouns)) {
      if (run.every((w) => known.has(nameKey(w)))) continue;
      const name = run.join(" ");
      const key = `${name}|${cited.join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ figure: name, cited });
    }
  }
  return out;
}

const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+(.*)$/;

/** An item's name: its bold lead, or the words before " - ", ":", "," or " (" (at most six). */
function itemName(item: string): string | null {
  const bold = /^\*\*([^*]{2,60})\*\*/.exec(item.trim());
  const lead = bold?.[1] ?? /^([^:,(–—]{2,60}?)(?:\s+[-–—]\s|:\s|,\s|\s\()/.exec(item.trim())?.[1];
  if (!lead) return null;
  const name = lead.replace(/\[\d{1,2}\]/g, "").replace(/[*_:.,\s-]+$/, "").trim();
  return name && name.split(/\s+/).length <= 6 ? name : null;
}

/**
 * Items one list names twice ("Walmart" as item 2 and item 7). A list runs until a heading or a
 * paragraph that isn't part of an item; the same name in two separate lists is fine.
 */
export function repeatedItems(markdown: string): string[] {
  const out: string[] = [];
  let names = new Map<string, string>();
  let inCode = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    if (inCode) continue;
    const item = LIST_ITEM.exec(line);
    if (!item) {
      if (/^\s*#/.test(line) || (/^\S/.test(line) && line.trim())) names = new Map();
      continue;
    }
    if (/^\s{2,}/.test(line)) continue; // sub-items
    const name = itemName(item[1]);
    if (!name) continue;
    const key = nameKey(name).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (names.has(key)) {
      if (!out.includes(names.get(key)!)) out.push(names.get(key)!);
    } else names.set(key, name);
  }
  return out;
}
