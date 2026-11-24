/**
 * Picking and ordering search hits before any page is read: the most relevant and, for
 * questions about what is new or current, the latest first. Pure functions (no network).
 */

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

const NEWS = /\b(news|headlines?|breaking|today|tonight|yesterday|this (week|weekend|morning)|right now|just (happened|announced|released)|live|ongoing)\b/i;
const RECENT =
  /\b(latest|newest|recent(ly)?|current(ly)?|now|nowadays|this (month|year|season)|upcoming|prices?|release date|released|launch(ed)?|updates?|updated|who (is|are) the|standings|rankings?)\b/i;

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
 * the question's words their title and snippet contain, and, when the question is about
 * something current, how new they are. A stale page (dated over two years ago) on a fresh
 * question sinks. Returns the best `limit`, best first.
 */
export function rankHits<T extends Hit>(
  hits: { hit: T; rank: number }[],
  question: string,
  today: string,
  fresh: Freshness,
  limit: number,
): T[] {
  const words = [...new Set(tokenize(question))];
  const window = fresh === "news" ? 30 : 730;
  const scored = hits.map(({ hit, rank }, i) => {
    const date = hitDate(hit);
    let score = 1 / (1 + rank * 0.35) + 0.8 * overlap(hit, words);
    if (fresh) {
      score += (fresh === "news" ? 1.2 : 0.6) * recency(date, today, window);
      if (date && Date.parse(today) - Date.parse(date) > 2 * 365 * DAY) score -= 0.5;
    }
    return { hit, score, i };
  });
  return scored
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((s) => s.hit);
}
