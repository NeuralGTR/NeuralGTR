/**
 * Searches knowledge bases the way big attachments are searched (lib/chat/retrieval.ts): BM25 over the words, and, where
 * an embedding server runs, the meaning too, fused. Built for collections far larger than a message's files: each
 * source's words are indexed once per page and its vectors once per device.
 */

import { embed, queryText } from "@/lib/chat/retrieval";
import { bm25Term, focusPassages, fuseRanks, looksLikeReferences, pickExcerpts, splitPassages, tokenize, type Passage } from "@/lib/search/rank";
import type { KnowledgeBase, KnowledgeSource } from "@/types/chat";

import { getText, getVectors, putVectors } from "./store";

interface SourceIndex {
  passages: string[];
  /** Words in each passage, and in all of them. */
  lengths: number[];
  words: number;
  /** Word -> [passage, times, passage, times, ...]. */
  postings: Map<string, number[]>;
}

export function indexText(text: string): SourceIndex {
  const passages = splitPassages(text);
  // A note shorter than a passage (splitPassages drops those) is still a document.
  if (!passages.length && text.trim()) passages.push(text.trim());
  const postings = new Map<string, number[]>();
  const lengths: number[] = [];
  let words = 0;
  passages.forEach((p, i) => {
    const counts = new Map<string, number>();
    const tokens = tokenize(p);
    for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (const [t, n] of counts) {
      const list = postings.get(t);
      if (list) list.push(i, n);
      else postings.set(t, [i, n]);
    }
    lengths.push(tokens.length);
    words += tokens.length;
  });
  return { passages, lengths, words, postings };
}

const indexes = new Map<string, SourceIndex>();

async function indexOf(id: string): Promise<SourceIndex | null> {
  const hit = indexes.get(id);
  if (hit) return hit;
  const text = await getText(id);
  if (text === null) return null;
  const made = indexText(text);
  indexes.set(id, made);
  return made;
}

/** Forgets sources that are gone. */
export function forgetIndexes(ids: Iterable<string>): void {
  for (const id of ids) {
    indexes.delete(id);
    vectors.delete(id);
  }
}

// ---------------------------------------------------------------------------------------------
// Vectors

/**
 * Numbers kept of each vector: Qwen3-Embedding is trained so that the first ones alone work nearly as well
 * (Matryoshka), and a quarter of them keeps 10,000 passages near 10 MB.
 */
export const VECTOR_DIMS = 256;
const EMBED_BATCH = 64;

const vectors = new Map<string, Float32Array>();

const shorten = (v: Float32Array): Float32Array => {
  const cut = v.slice(0, VECTOR_DIMS);
  const n = Math.hypot(...cut) || 1;
  return cut.map((x) => x / n);
};

async function vectorsOf(id: string, passages: number): Promise<Float32Array | null> {
  const v = vectors.get(id) ?? (await getVectors(id));
  if (!v || v.length !== passages * VECTOR_DIMS) return null;
  vectors.set(id, v);
  return v;
}

/** After a failed call, the embedding server isn't asked again for this long. */
const RETRY_MS = 60_000;
let downUntil = 0;
/** One round at a time; a source asked for while one runs waits for the next search or addition. */
let embedding = false;

/** Embeds the sources that have no vectors yet, one after another; stops quietly at the first failure (no embedding server). */
export async function embedSources(ids: string[], signal: AbortSignal): Promise<void> {
  if (embedding || Date.now() < downUntil) return;
  embedding = true;
  try {
    await embedEach(ids, signal);
  } finally {
    embedding = false;
  }
}

async function embedEach(ids: string[], signal: AbortSignal): Promise<void> {
  for (const id of ids) {
    const index = await indexOf(id);
    if (!index?.passages.length || (await vectorsOf(id, index.passages.length))) continue;
    const all = new Float32Array(index.passages.length * VECTOR_DIMS);
    try {
      for (let i = 0; i < index.passages.length; i += EMBED_BATCH) {
        const made = await embed(index.passages.slice(i, i + EMBED_BATCH), signal);
        if (made.some((v) => v.length < VECTOR_DIMS)) return;
        made.forEach((v, j) => all.set(shorten(v), (i + j) * VECTOR_DIMS));
      }
    } catch {
      downUntil = Date.now() + RETRY_MS;
      return;
    }
    vectors.set(id, all);
    await putVectors(id, all);
  }
}

// ---------------------------------------------------------------------------------------------
// Search

/** Documents a message gets passages from at most: the best few answer better than a line from each of fifty. */
const MAX_DOCUMENTS = 12;
/** Passages taken by meaning alone into the ranking. */
const DENSE_POOL = 60;

export interface Found {
  base: KnowledgeBase;
  source: KnowledgeSource;
  text: string;
}

export interface KnowledgeResult {
  found: Found[];
  /** Sources whose text isn't on this device (still coming from the account, or the browser dropped it). */
  missing: KnowledgeSource[];
}

/** The passages of `bases` that best answer `query`, at most `budget` characters, best document first. */
export async function searchKnowledge(bases: KnowledgeBase[], query: string, budget: number, signal?: AbortSignal): Promise<KnowledgeResult> {
  const missing: KnowledgeSource[] = [];
  const docs: { base: KnowledgeBase; source: KnowledgeSource; index: SourceIndex }[] = [];
  let paused = performance.now();
  for (const base of bases) {
    for (const source of base.sources) {
      const index = await indexOf(source.id);
      if (index) docs.push({ base, source, index });
      else missing.push(source);
      // A large base's first search indexes every text: let the page draw in between.
      if (performance.now() - paused > 30) {
        await new Promise((r) => setTimeout(r));
        paused = performance.now();
      }
    }
  }
  signal?.throwIfAborted();

  const N = docs.reduce((n, d) => n + d.index.passages.length, 0);
  const average = docs.reduce((n, d) => n + d.index.words, 0) / (N || 1) || 1;
  const terms = [...new Set(tokenize(query))];
  const scores = docs.map(() => new Map<number, number>());
  for (const term of terms) {
    const lists = docs.map((d) => d.index.postings.get(term));
    const n = lists.reduce((sum, l) => sum + (l?.length ?? 0) / 2, 0);
    lists.forEach((list, doc) => {
      for (let i = 0; i < (list?.length ?? 0); i += 2) {
        const p = list![i];
        scores[doc].set(p, (scores[doc].get(p) ?? 0) + bm25Term(list![i + 1], n, N, docs[doc].index.lengths[p], average));
      }
    });
  }

  const dense = await denseBest(docs, query, signal);
  for (const [doc, found] of dense?.entries() ?? []) for (const p of found.top) if (!scores[doc].has(p)) scores[doc].set(p, 0);

  const passages: Passage[] = scores.flatMap((byPassage, doc) =>
    [...byPassage].map(([index, score]) => {
      const text = docs[doc].index.passages[index];
      return { doc, index, text, score: looksLikeReferences(text) ? score * 0.1 : score };
    }),
  );
  if (!passages.length) return { found: [], missing };
  const likeness = dense && passages.map((p) => dense[p.doc].similarity(p.index));
  const focused = focusPassages(passages, likeness, likeness ? fuseRanks(passages, likeness) : passages);
  const best = new Map<number, number>();
  for (const p of focused) best.set(p.doc, Math.max(best.get(p.doc) ?? 0, p.score));
  const order = [...best].sort((a, b) => b[1] - a[1]).slice(0, MAX_DOCUMENTS).map(([doc]) => doc);
  const chosen = new Set(order);
  const excerpts = pickExcerpts(docs.length, focused.filter((p) => chosen.has(p.doc)), budget);
  return { found: order.flatMap((doc) => (excerpts[doc] ? [{ base: docs[doc].base, source: docs[doc].source, text: excerpts[doc] }] : [])), missing };
}

/** Per document, its passages nearest the query in meaning among the best overall; null without vectors or a server. */
async function denseBest(docs: { source: KnowledgeSource; index: SourceIndex }[], query: string, signal?: AbortSignal) {
  const vecs = await Promise.all(docs.map((d) => vectorsOf(d.source.id, d.index.passages.length)));
  if (!vecs.some(Boolean)) return null;
  let q: Float32Array;
  try {
    q = shorten((await embed([queryText(query)], signal))[0]);
  } catch (e) {
    if (signal?.aborted) throw e;
    return null;
  }
  const likeness = vecs.map((v) => {
    const out = new Float32Array((v?.length ?? 0) / VECTOR_DIMS);
    for (let p = 0; p < out.length; p++) for (let d = 0; d < VECTOR_DIMS; d++) out[p] += q[d] * v![p * VECTOR_DIMS + d];
    return out;
  });
  const top = likeness
    .flatMap((l, doc) => Array.from(l, (score, p) => ({ doc, p, score })))
    .sort((a, b) => b.score - a.score)
    .slice(0, DENSE_POOL);
  return docs.map((_, doc) => ({ top: top.filter((t) => t.doc === doc).map((t) => t.p), similarity: (p: number) => likeness[doc][p] ?? 0 }));
}
