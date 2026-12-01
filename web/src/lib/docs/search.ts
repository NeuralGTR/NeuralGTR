/**
 * The docs search (docs/product/docs-site.md#search): the page fetches a small index of every page once, on first
 * use, and searches it in the browser, so typing makes no requests. Pure: the scoring and the loading lifecycle.
 */

export interface SearchEntry {
  slug: string;
  title: string;
  description: string;
  section: string;
  headings: { id: string; text: string }[];
  text: string;
}

export interface SearchHit {
  slug: string;
  title: string;
  section: string;
  /** The heading the query matched, if any: the link goes straight to it. */
  heading: { id: string; text: string } | null;
  snippet: string;
}

const words = (q: string) =>
  q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 || /\d/.test(w));

/**
 * Pages matching every word of the query (as a word start, so "loc" finds "local"), best first: a title match counts
 * most, then a heading, the description and the text.
 */
export function searchDocs(index: SearchEntry[], query: string, limit = 8): SearchHit[] {
  const q = words(query);
  if (!q.length) return [];
  const has = (hay: string, w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu").test(hay);
  const scored: { hit: SearchHit; score: number }[] = [];
  for (const e of index) {
    let score = 0;
    let heading: SearchHit["heading"] = null;
    let all = true;
    for (const w of q) {
      const h = e.headings.find((x) => has(x.text, w));
      const s = (has(e.title, w) ? 10 : 0) + (h ? 5 : 0) + (has(e.description, w) ? 3 : 0) + (has(e.text, w) ? 1 : 0);
      if (!s) {
        all = false;
        break;
      }
      if (h && !heading && !has(e.title, w)) heading = h;
      score += s;
    }
    if (!all) continue;
    scored.push({ hit: { slug: e.slug, title: e.title, section: e.section, heading, snippet: snippet(e, q[0], has) }, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.hit.title.localeCompare(b.hit.title))
    .slice(0, limit)
    .map((s) => s.hit);
}

function snippet(e: SearchEntry, w: string, has: (hay: string, w: string) => boolean): string {
  if (has(e.description, w) || has(e.title, w)) return e.description;
  const i = e.text.toLowerCase().indexOf(w);
  if (i < 0) return e.description;
  const start = Math.max(0, e.text.lastIndexOf(" ", Math.max(0, i - 50)) + 1);
  const cut = e.text.slice(start, start + 150).replace(/\s+/g, " ");
  return `${start > 0 ? "…" : ""}${cut}${start + 150 < e.text.length ? "…" : ""}`;
}

// --- Loading the index: idle until first use, then loading, ready or failed (a retry starts a new attempt). ---

export type SearchIndexState =
  | { status: "idle" }
  | { status: "loading"; attempt: number }
  | { status: "ready"; index: SearchEntry[] }
  | { status: "failed"; attempt: number };

export type SearchIndexEvent =
  | { type: "load" }
  | { type: "loaded"; attempt: number; index: SearchEntry[] }
  | { type: "failed"; attempt: number };

export function searchIndexTransition(state: SearchIndexState, event: SearchIndexEvent): SearchIndexState {
  switch (event.type) {
    case "load":
      if (state.status === "idle") return { status: "loading", attempt: 1 };
      if (state.status === "failed") return { status: "loading", attempt: state.attempt + 1 };
      return state;
    case "loaded":
      return state.status === "loading" && state.attempt === event.attempt ? { status: "ready", index: event.index } : state;
    case "failed":
      return state.status === "loading" && state.attempt === event.attempt ? { status: "failed", attempt: event.attempt } : state;
  }
}

/** The attempt to start a fetch for, if the state is loading. */
export const loadingAttempt = (s: SearchIndexState) => (s.status === "loading" ? s.attempt : null);
