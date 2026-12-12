/**
 * Picking and ordering search hits before any page is read: the most relevant and, for
 * questions about what is new or current, the latest first. Pure functions (no network).
 */

import { anyPhrase } from "@/lib/text-languages";
import { tokenize } from "./rank";

/** One SearXNG result (the fields we use). */
export interface Hit {
  title?: string;
  url?: string;
  content?: string;
  /** ISO date-time when the engine knows it (news engines do). */
  publishedDate?: string | null;
}

/**
 * How much the question cares about recency: `news` (today, this week, headlines),
 * `recent` (latest, current, prices, this year), or null (timeless).
 */
export type Freshness = "news" | "recent" | null;

// In each language the rules cover (lib/text-languages.ts).
const NEWS = anyPhrase({
  en: "news|headlines?|breaking|today|tonight|yesterday|this (week|weekend|morning)|right now|just (happened|announced|released)|live|ongoing",
  es: "noticias|titulares|última hora|hoy|esta noche|ayer|esta semana|ahora mismo|en directo|en vivo",
  pt: "notícias|manchetes|última hora|hoje|esta noite|ontem|esta semana|agora mesmo|ao vivo",
  fr: "actualités?|infos|dernière minute|aujourd'hui|ce soir|hier|cette semaine|en ce moment|en direct",
  de: "nachrichten|schlagzeilen|eilmeldung|heute|heute abend|gestern|diese woche|gerade jetzt|live",
  it: "notizie|ultim'ora|oggi|stasera|ieri|questa settimana|in diretta",
});
const RECENT = anyPhrase({
  en: "latest|newest|recent(ly)?|current(ly)?|now|nowadays|this (month|year|season)|upcoming|prices?|release date|released|launch(ed)?|updates?|updated|who (is|are) the|standings|rankings?",
  es: "últim[oa]s?|reciente(s|mente)?|actual(es|mente)?|ahora|este (mes|año)|precios?|lanzamiento|clasificación",
  pt: "últim[oa]s?|recente(s|mente)?|atua(l|is|lmente)|agora|este (mês|ano)|preços?|lançamento|classificação",
  fr: "derni(er|ère|ers|ères)|récent(e|es|s)?|récemment|actuel(le|s|les)?|actuellement|maintenant|cette année|ce mois-ci|prix|sortie|classement",
  de: "neueste[nrs]?|aktuelle?[nrs]?|aktuell|jetzt|dieses jahr|diesen monat|preise?|erscheinungsdatum|rangliste",
  it: "ultim[oie]|recent[ei]|recentemente|attual(e|i|mente)|adesso|ora|quest'anno|questo mese|prezz[oi]|uscita|classifica",
});

export function freshness(question: string, today: string): Freshness {
  if (NEWS.test(question)) return "news";
  const year = Number(today.slice(0, 4));
  const years = (question.match(/\b(19|20)\d{2}\b/g) ?? []).map(Number);
  if (years.length && years.every((y) => y < year - 1)) return null; // about the past, however it's phrased
  if (RECENT.test(question) || years.some((y) => y >= year - 1)) return "recent";
  return null;
}

/** Extra SearXNG parameters for the fresh variant of a query. */
export function freshParams(f: Freshness): Record<string, string> | null {
  if (f === "news") return { categories: "news", time_range: "month" };
  if (f === "recent") return { time_range: "year" };
  return null;
}

/** The hit's publication date (YYYY-MM-DD): the engine's date, else a date in its URL. */
export function hitDate(hit: Hit): string | undefined {
  const d = hit.publishedDate && /^\d{4}-\d{2}-\d{2}/.exec(hit.publishedDate)?.[0];
  if (d && d >= "1995") return d;
  const m = /\/((?:19|20)\d{2})[/-](0[1-9]|1[0-2])(?:[/-](0[1-9]|[12]\d|3[01]))?(?=[/-])/.exec(hit.url ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3] ?? "01"}` : undefined;
}

const DAY = 86_400_000;

/** Four-digit years (1900-2099) in a text, each once. */
export function yearsIn(text: string): number[] {
  return [...new Set((text.match(/\b(?:19|20)\d{2}\b/g) ?? []).map(Number))];
}

/** 1 for today, falling to 0 over `days`; undefined dates get 0. */
function recency(date: string | undefined, today: string, days: number): number {
  if (!date) return 0;
  const age = (Date.parse(today) - Date.parse(date)) / DAY;
  if (!Number.isFinite(age)) return 0;
  return Math.max(0, 1 - Math.max(0, age) / days);
}

/** Share of the question's words in the hit's title and snippet (title counts double). */
function overlap(hit: Hit, words: string[]): number {
  if (!words.length) return 0;
  const title = new Set(tokenize(hit.title ?? ""));
  const body = new Set(tokenize(`${hit.content ?? ""} ${hit.url ?? ""}`));
  let s = 0;
  for (const w of words) s += title.has(w) ? 1 : body.has(w) ? 0.5 : 0;
  return s / words.length;
}

/**
 * Orders hits by a blend of: where the engines ranked them (`rank`, 0 = best), how many of
 * the question's words their title and snippet contain, and the year and month they are from:
 * - A question that names a year ("best phones 2026") wants pages about that year: a page that
 *   mentions it rises; one whose title or URL names only other years, or that was published
 *   before it, sinks. Engines often answer "2026" with last year's pages.
 * - A question about something current wants this month's and this year's pages first: newer
 *   pages rise, pages from this month and year get a bonus, and a page titled with a past year
 *   ("best laptops of 2024") or dated over two years ago sinks.
 * - Otherwise this year's pages get only a small tie-breaking bonus.
 * Returns the best `limit`, best first.
 */
export function rankHits<T extends Hit>(
  hits: { hit: T; rank: number }[],
  question: string,
  today: string,
  fresh: Freshness,
  limit: number,
): T[] {
  const words = [...new Set(tokenize(question))];
  const window = fresh === "news" ? 30 : 365;
  const year = today.slice(0, 4);
  const month = today.slice(0, 7);
  const asked = yearsIn(question);
  const scored = hits.map(({ hit, rank }, i) => {
    const date = hitDate(hit);
    const named = yearsIn(`${hit.title ?? ""} ${hit.url ?? ""}`);
    const mentioned = yearsIn(`${hit.title ?? ""} ${hit.url ?? ""} ${hit.content ?? ""}`);
    let score = 1 / (1 + rank * 0.35) + 0.8 * overlap(hit, words);
    if (asked.length) {
      if (mentioned.some((y) => asked.includes(y))) score += 0.6;
      else if (named.length || (date && Number(date.slice(0, 4)) < Math.min(...asked))) score -= 0.6;
    }
    if (fresh) {
      score += (fresh === "news" ? 1.2 : 0.6) * recency(date, today, window);
      if (date?.startsWith(month)) score += 0.3;
      if (date?.startsWith(year)) score += 0.3;
      if (!asked.length && named.length && Math.max(...named) < Number(year)) score -= 0.4;
      if (date && Date.parse(today) - Date.parse(date) > 2 * 365 * DAY) score -= 0.5;
    } else if (!asked.length && date?.startsWith(year)) {
      score += 0.1;
    }
    return { hit, score, i };
  });
  return scored
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((s) => s.hit);
}
