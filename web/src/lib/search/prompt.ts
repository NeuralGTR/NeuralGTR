/** Prompts for the search layer: writing queries, and grounding the answer in sources. */

import type { SearchSource } from "@/types/chat";

export const MAX_QUERIES = 3;

export function queryPrompt(question: string, today: string): string {
  return [
    `Today is ${today}. Write up to ${MAX_QUERIES - 1} short web search queries that would find the information needed to answer the message below.`,
    "Use the language of the message. Do not guess years or facts you are unsure of: for the latest or current things, search for them without a year.",
    "One query per line, at most 10 words each, no numbering, no quotes, no explanation.",
    "",
    `Message: ${question}`,
  ].join("\n");
}

/** A query that repeats itself (a sampling loop) or rambles. */
const degenerate = (q: string) => {
  const words = q.toLowerCase().split(/\s+/);
  return words.length > 14 || new Set(words).size < words.length * 0.6;
};

/**
 * The search queries: the user's own words first (always relevant, never stale),
 * then the model's rewrites, minus duplicates and degenerate ones.
 */
export function parseQueries(output: string, question: string): string[] {
  const first = question.replace(/\s+/g, " ").trim().slice(0, 200);
  const seen = new Set<string>([first.toLowerCase()]);
  const queries: string[] = [first];
  for (const raw of output.split("\n")) {
    const q = raw
      .replace(/^\s*(?:[-*•]|\d+[.)]|query\s*\d*:)\s*/i, "")
      .replace(/^["'“]|["'”]$/g, "")
      .trim();
    if (q.length < 2 || q.length > 150 || degenerate(q) || /^(here|sure|queries)\b/i.test(q) || seen.has(q.toLowerCase()))
      continue;
    seen.add(q.toLowerCase());
    queries.push(q);
    if (queries.length === MAX_QUERIES) break;
  }
  return queries;
}

/** The user's message with numbered sources and citation instructions attached. */
export function groundedMessage(question: string, sources: SearchSource[], excerpts: string[], today: string): string {
  const blocks = sources.map((s, i) => `[${s.n}] ${s.title}\nURL: ${s.url}\n${excerpts[i] || s.snippet}`);
  return [
    `Web search results (retrieved ${today}):`,
    "",
    blocks.join("\n\n"),
    "",
    "Answer the question below directly and in full, using these results where they are relevant and your own knowledge otherwise.",
    "Your own knowledge may be out of date: for recent or current facts, trust the results over memory.",
    "Cite the sources you use inline as [1], [2] after the sentence they support. If the results disagree, say so. Do not list the sources again at the end.",
    "",
    `Question: ${question}`,
  ].join("\n");
}
