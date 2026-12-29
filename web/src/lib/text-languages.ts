/**
 * Word rules in more than one language (docs/product/web.md#rules-in-other-languages). The quick rules that decide
 * without a model (Auto search, asking for the place, which visual a message wants, memory hints, the cited-answer
 * check) used to be English word lists, so a message in another language fell through to the slower path or was
 * misread. Each rule is now a table of phrases per language, matched on the message itself, never on the UI language:
 * a Spanish speaker using the English interface writes Spanish.
 *
 * All of a rule's languages are tested at once, so a short message needs no language detection. Phrases are chosen so
 * they aren't everyday words in another listed language (German "die" is never a phrase). A message in a language
 * no table covers behaves as before: the rule doesn't fire and the model decides.
 */

/** The languages the rules cover: English plus the most used ones written in the Latin alphabet. */
export const RULE_LANGUAGES = ["en", "es", "pt", "fr", "de", "it"] as const;
export type RuleLanguage = (typeof RULE_LANGUAGES)[number];

/** Per language, the phrases as one regular-expression alternation ("hoy|esta noche|ayer"). */
export type PhraseTable = Partial<Record<RuleLanguage, string>>;

// Whole words in any script: JavaScript's \b only knows ASCII, so it fails next to "ú", "ß" or "ç".
const START = "(?<![\\p{L}\\p{N}])";
const END = "(?![\\p{L}\\p{N}])";

/**
 * One case-insensitive regular expression for every language's phrases, each matched as whole words. `at: "start"`
 * matches only at the start of the text (small talk). Typographic apostrophes match too ("don’t", "aujourd’hui").
 */
export function anyPhrase(table: PhraseTable, { at = "anywhere" }: { at?: "start" | "anywhere" } = {}): RegExp {
  const body = RULE_LANGUAGES.flatMap((l) => (table[l] ? [`(?:${table[l]})`] : []))
    .join("|")
    .replace(/'/g, "['’]");
  return new RegExp(`${at === "start" ? "^" : START}(?:${body})${END}`, "iu");
}

/** Words so common in each language that a few of them say which language a longer text is in. */
const FUNCTION_WORDS: Record<RuleLanguage, ReadonlySet<string>> = {
  en: new Set("the and is are of to that it with for was this not be have".split(" ")),
  es: new Set("el los las y es son que un una por para con no se del al está".split(" ")),
  pt: new Set("o os e é são que um uma por para com não do da dos das está".split(" ")),
  fr: new Set("le les et est sont que un une pour avec ne pas du des au cette".split(" ")),
  de: new Set("der die das und ist sind nicht ein eine mit von zu den dem auf auch".split(" ")),
  it: new Set("il lo gli e è sono che un una per con non del della dei anche".split(" ")),
};

/**
 * The language a longer text (a reply, a page) is written in, from its most common words, or null when no listed
 * language clearly leads (too short, another language, a mix). For rules that depend on the language's grammar,
 * such as German capitalising every noun.
 */
export function textLanguage(text: string): RuleLanguage | null {
  const counts = new Map<RuleLanguage, number>();
  for (const w of text.toLowerCase().match(/[\p{L}]+/gu) ?? [])
    for (const l of RULE_LANGUAGES) if (FUNCTION_WORDS[l].has(w)) counts.set(l, (counts.get(l) ?? 0) + 1);
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] < 4 || (second && first[1] < second[1] * 1.5)) return null;
  return first[0];
}
