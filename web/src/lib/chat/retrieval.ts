/**
 * Hybrid document search for project files and big attachments: BM25 keyword scores
 * fused with embedding similarity (reciprocal rank fusion), the standard RAG retrieval
 * setup. Embeddings come from `/api/embed` (scripts/serve/embed.sh); without it, this is
 * plain BM25 (`fitDocuments`).
 */

import { documentsOf, excerptBudget, fitDocuments, withExcerpts } from "@/lib/chat/attachments";
import { focusPassages, fuseRanks, pickExcerpts, rankPassages, type Passage } from "@/lib/search/rank";
import type { ChatMessage } from "@/types/chat";

/** Qwen3-Embedding is trained with an instruction on the query side only. */
export const queryText = (q: string) =>
  `Instruct: Given a question, retrieve passages from the user's documents that answer it\nQuery: ${q}`;

const BATCH = 64;
const MAX_CACHE = 20_000;
/** After a failed call, don't try the embedding server again for this long. */
const RETRY_MS = 60_000;

/** Passage text -> unit vector, for this page's lifetime (documents are embedded once, not per question). */
const cache = new Map<string, Float32Array>();
let downUntil = 0;

const unit = (v: number[]) => {
  const n = Math.hypot(...v) || 1;
  return Float32Array.from(v, (x) => x / n);
};

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Each text as a unit vector. Throws when no embedding server is reachable. */
export async function embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
  const res = await fetch("/api/embed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input: texts }),
    signal,
  });
  if (!res.ok) throw new Error(`embed ${res.status}`);
  const { embeddings } = (await res.json()) as { embeddings: number[][] };
  if (embeddings.length !== texts.length) throw new Error("embed: wrong count");
  return embeddings.map(unit);
}

/** Similarity of each passage to the query, or null when no embedding server is reachable. */
export async function denseScores(passages: string[], query: string, signal?: AbortSignal): Promise<number[] | null> {
  if (Date.now() < downUntil) return null;
  try {
    const missing = [...new Set(passages.filter((p) => !cache.has(p)))];
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      (await embed(batch, signal)).forEach((v, j) => cache.set(batch[j], v));
    }
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
    const [q] = await embed([queryText(query)], signal);
    return passages.map((p) => cosine(q, cache.get(p)!));
  } catch (e) {
    if (signal?.aborted) throw e;
    downUntil = Date.now() + RETRY_MS;
    return null;
  }
}

/** Most passages embedded per question. */
export const MAX_DENSE = 1500;

/** The passages worth embedding when there are too many: keyword matches first, best first. */
export function densePool(passages: Passage[], max = MAX_DENSE): Passage[] {
  return [...passages].sort((a, b) => b.score - a.score || a.doc - b.doc || a.index - b.index).slice(0, max);
}

/**
 * `fitDocuments` with hybrid ranking: when the chat's documents are bigger than `budget`
 * characters, keeps the passages that best answer `question` by keywords or by meaning.
 */
export async function fitDocumentsHybrid(
  history: ChatMessage[],
  question: string,
  budget: number,
  /** False keeps the text off the embedding server: keywords only. */
  byMeaning = true,
): Promise<ChatMessage[]> {
  const docs = documentsOf(history);
  if (docs.reduce((n, a) => n + a.text.length, 0) <= budget) return history;
  const passages = rankPassages(
    docs.map((a) => a.text),
    question,
  );
  // A huge file (a 6 MB chat export is ~12K passages) is embedded only where the keywords point:
  // the best BM25 matches, then the rest by order, up to MAX_DENSE passages.
  const pool = passages.length > MAX_DENSE ? densePool(passages) : passages;
  const dense = pool.length && byMeaning ? await denseScores(pool.map((p) => p.text), question) : null;
  if (!dense) return fitDocuments(history, question, budget);
  return withExcerpts(history, pickExcerpts(docs.length, focusPassages(pool, dense, fuseRanks(pool, dense)), excerptBudget(budget)));
}
