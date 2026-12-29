/** BM25 passage ranking: picks the parts of fetched pages that answer the question. */

const STOP = new Set(
  "a an and are as at be by for from has have how i in is it of on or that the this to was what when where which who why will with you your do does did can".split(" "),
);

export function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length > 1 && !STOP.has(t));
}

/** Splits text into passages of about `size` characters on line/sentence boundaries. */
export function splitPassages(text: string, size = 500): string[] {
  const parts = text.split(/\n+|(?<=[.!?])\s+/);
  const out: string[] = [];
  let cur = "";
  for (const p of parts) {
    if (cur && cur.length + p.length + 1 > size) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur} ${p}` : p;
    while (cur.length > size * 2) {
      out.push(cur.slice(0, size));
      cur = cur.slice(size);
    }
  }
  if (cur.trim()) out.push(cur);
  return out.map((s) => s.trim()).filter((s) => s.length > 40);
}

/**
 * A passage that reads like a citation list ("Retrieved 2026-02-20", "↑", ISBNs): titles of other
 * articles, which mention other subjects (a page about the B28 citing "Railways plans B35"). Such
 * passages match the query's words but state nothing reliable about it, so they rank low.
 */
export function looksLikeReferences(text: string): boolean {
  return (text.match(/\bRetrieved\b|\bArchived\b|↑|\^ |\bISBN\b|\bdoi:|\bAccessed\b/gi) ?? []).length >= 2;
}

export interface Passage {
  doc: number;
  index: number;
  text: string;
  score: number;
}

/** One query word's part of a passage's Okapi BM25 score (k1=1.5, b=0.75): it is in the passage `f` times and in `n` of `N` passages. */
export function bm25Term(f: number, n: number, N: number, length: number, average: number): number {
  return (Math.log(1 + (N - n + 0.5) / (n + 0.5)) * f * 2.5) / (f + 1.5 * (1 - 0.75 + (0.75 * length) / average));
}

/** Scores every passage of every document against the query (Okapi BM25). */
export function rankPassages(docs: string[], query: string, size = 500): Passage[] {
  const q = [...new Set(tokenize(query))];
  const passages = docs.flatMap((d, doc) => splitPassages(d, size).map((text, index) => ({ doc, index, text })));
  if (!passages.length) return [];
  const toks = passages.map((p) => tokenize(p.text));
  const avg = toks.reduce((n, t) => n + t.length, 0) / toks.length || 1;
  const df = new Map<string, number>();
  for (const t of toks) for (const term of new Set(t)) df.set(term, (df.get(term) ?? 0) + 1);
  const N = toks.length;
  return passages.map((p, i) => {
    const tf = new Map<string, number>();
    for (const term of toks[i]) tf.set(term, (tf.get(term) ?? 0) + 1);
    let score = 0;
    for (const term of q) {
      const f = tf.get(term) ?? 0;
      if (f) score += bm25Term(f, df.get(term) ?? 0, N, toks[i].length, avg);
    }
    return { ...p, score: looksLikeReferences(p.text) ? score * 0.1 : score };
  });
}

/**
 * Picks the best passages within `budget` characters, at least one per document
 * that has any match, and returns them per document in reading order.
 */
export function selectExcerpts(docs: string[], query: string, budget: number, size = 500): string[] {
  return pickExcerpts(docs.length, rankPassages(docs, query, size), budget);
}

/** `selectExcerpts` for passages already scored (e.g. by `fuseRanks`); only scores > 0 count as matches. */
export function pickExcerpts(docCount: number, passages: Passage[], budget: number): string[] {
  const ranked = [...passages].sort((a, b) => b.score - a.score);
  const chosen: Passage[] = [];
  let used = 0;
  const take = (p: Passage) => {
    if (used + p.text.length > budget || chosen.includes(p)) return;
    chosen.push(p);
    used += p.text.length;
  };
  // Best passage of each document first (diversity), then the rest by score.
  const seen = new Set<number>();
  for (const p of ranked) {
    if (seen.has(p.doc)) continue;
    seen.add(p.doc);
    take(p);
  }
  for (const p of ranked) if (p.score > 0) take(p);
  return Array.from({ length: docCount }, (_, d) =>
    chosen
      .filter((p) => p.doc === d)
      .sort((a, b) => a.index - b.index)
      .map((p) => p.text)
      .join(" … "),
  );
}

/**
 * Hybrid search: reciprocal rank fusion (k = 60) of the BM25 scores already on `passages`
 * and `dense` similarity scores (one per passage). A passage high in either list ranks high.
 */
export function fuseRanks(passages: Passage[], dense: number[], k = 60): Passage[] {
  const rankOf = (scores: number[]) => {
    const order = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]);
    const rank = new Array<number>(scores.length);
    order.forEach((i, r) => (rank[i] = r));
    return rank;
  };
  const bm25 = rankOf(passages.map((p) => p.score));
  const vec = rankOf(dense);
  return passages.map((p, i) => ({
    ...p,
    // A passage with no keyword match only gets the dense half.
    score: (p.score > 0 ? 1 / (k + bm25[i] + 1) : 0) + 1 / (k + vec[i] + 1),
  }));
}

/** Share of the best keyword score a document passage needs to be sent at all. */
export const MIN_SHARE = 0.3;
/** Earliest strong matches always sent ("when did we first…"). */
export const EARLIEST = 3;
/** Best passages by meaning alone that are sent even without a strong keyword match. */
export const DENSE_TOP = 12;

/**
 * The document passages worth sending for a question: those whose keyword score is near the
 * best (a rare word like a name decides; a common one like "idea" alone doesn't), the top few
 * by meaning (`dense`, one per passage) when embeddings are on, and the earliest strong matches
 * ahead of the rest. `scored` is `passages` re-scored (e.g. `fuseRanks`), same order; its scores
 * order the picking. Nothing comes back when nothing matches, so the model is told so rather
 * than shown noise.
 */
export function focusPassages(passages: Passage[], dense?: number[] | null, scored: Passage[] = passages): Passage[] {
  let top = 0;
  for (const p of passages) if (p.score > top) top = p.score;
  const strong = (i: number) => top > 0 && passages[i].score >= top * MIN_SHARE;
  const keep = new Set<number>();
  passages.forEach((_, i) => strong(i) && keep.add(i));
  if (dense) {
    const order = dense.map((_, i) => i).sort((a, b) => dense[b] - dense[a]);
    for (const i of order.slice(0, DENSE_TOP)) keep.add(i);
  }
  const idx = [...keep];
  const firsts = new Set(
    idx
      .filter(strong)
      .sort((a, b) => passages[a].doc - passages[b].doc || passages[a].index - passages[b].index)
      .slice(0, EARLIEST),
  );
  const best = idx.reduce((m, i) => Math.max(m, scored[i].score), 0);
  return idx.map((i) => (firsts.has(i) ? { ...scored[i], score: best + 1 } : scored[i]));
}
