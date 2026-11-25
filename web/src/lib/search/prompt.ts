/** Prompts for the search layer: writing queries, and grounding the answer in sources. */

import { NOW_PREFIX } from "@/lib/chat/context";
import type { SearchSource } from "@/types/chat";

import { yearsIn } from "./hits";

export const MAX_QUERIES = 3;

export function queryPrompt(question: string, today: string): string {
  return [
    `Today is ${today}. Write up to ${MAX_QUERIES - 1} short web search queries that would find the information needed to answer the message below.`,
    "Use the language of the message. If the message names a year, keep that exact year in the queries. Otherwise do not add years or facts you are unsure of: for the latest or current things, search for them without a year.",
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
 * A query's years, kept only where the conversation wrote them. The query writer tends to add
 * the year it thinks it is (its training year), so "best phones 2026" came back as "best phones
 * 2025". A year nobody wrote becomes the question's year when it names exactly one, else is dropped.
 */
function fixYears(query: string, allowed: Set<number>, asked: number[]): string {
  return query
    .replace(/\b(?:19|20)\d{2}\b/g, (y) => (allowed.has(Number(y)) ? y : asked.length === 1 ? String(asked[0]) : ""))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The search queries: the user's own words first (always relevant, never stale),
 * then the model's rewrites, minus duplicates and degenerate ones. `context` is the
 * earlier conversation (or text found so far): years it names may appear in rewrites.
 * With `today`, the current year may too, unless the question names other years.
 */
export function parseQueries(output: string, question: string, context = "", today = ""): string[] {
  const first = question.replace(/\s+/g, " ").trim().slice(0, 200);
  const asked = yearsIn(question);
  // The user's date line (lib/chat/context.ts) is not something the conversation said.
  const said = context
    .split("\n")
    .filter((l) => !l.startsWith(NOW_PREFIX))
    .join("\n");
  const allowed = new Set([...asked, ...yearsIn(said)]);
  if (today && !asked.length) allowed.add(Number(today.slice(0, 4)));
  const seen = new Set<string>([first.toLowerCase()]);
  const queries: string[] = [first];
  for (const raw of output.split("\n")) {
    const q = fixYears(
      raw
        .replace(/^\s*(?:[-*•]|\d+[.)]|query\s*\d*:)\s*/i, "")
        .replace(/^["'“]|["'”]$/g, "")
        .trim(),
      allowed,
      asked,
    );
    if (q.length < 2 || q.length > 150 || degenerate(q) || /^(here|sure|queries)\b/i.test(q) || seen.has(q.toLowerCase()))
      continue;
    seen.add(q.toLowerCase());
    queries.push(q);
    if (queries.length === MAX_QUERIES) break;
  }
  return queries;
}

/** Deep research: queries for what the first round of results did not cover. */
export function followUpPrompt(question: string, searched: string[], found: string, today: string): string {
  return [
    `Today is ${today}. You are researching the question below. These searches were done: ${searched.join(" · ")}.`,
    "Here is what they found:",
    found,
    "",
    `Write up to ${MAX_QUERIES - 1} more web search queries for important parts of the question these results do not cover yet (other angles, primary sources, numbers, recent developments, opposing views).`,
    "One query per line, at most 10 words each, no numbering, no quotes, no explanation.",
    "",
    `Question: ${question}`,
  ].join("\n");
}

/** Deep research: the sources plus instructions for a structured, cited report. */
export function researchMessage(question: string, sources: SearchSource[], excerpts: string[], today: string): string {
  const blocks = sources.map((s, i) => `${sourceHead(s)}\n${sourceText(s.snippet, excerpts[i])}`);
  return [
    `Research results (retrieved ${today}):`,
    "",
    blocks.join("\n\n"),
    "",
    "Write a thorough research report that answers the question below, based on these results and your own knowledge.",
    "Start with a short summary of the answer, then sections with headings covering the main points, the evidence, and where sources disagree or evidence is weak. Present every significant perspective fairly.",
    "Your own knowledge may be out of date: for recent or current facts, trust the results over memory, and the newest results over older ones.",
    "Cite sources inline as [1], [2] after the sentences they support. Do not list the sources again at the end.",
    "",
    `Question: ${question}`,
  ].join("\n");
}

/** The user's message with numbered sources and citation instructions attached. */
/**
 * A source's text: the search engine's snippet (a short summary of the page that is about the
 * question), then the page excerpts, unless the excerpts already contain the snippet.
 */
export function sourceText(snippet: string, excerpt: string | undefined): string {
  const sn = snippet.trim();
  const ex = (excerpt ?? "").trim();
  if (!ex) return sn;
  if (!sn || ex.includes(sn.slice(0, 80))) return ex;
  return `${sn}\n${ex}`;
}

/** "[n] title", "URL: …" and, when known, "Published: YYYY-MM-DD" (grounded.py writes the same). */
export const sourceHead = (s: SearchSource) => `[${s.n}] ${s.title}\nURL: ${s.url}${s.published ? `\nPublished: ${s.published}` : ""}`;

export function groundedMessage(question: string, sources: SearchSource[], excerpts: string[], today: string): string {
  const blocks = sources.map((s, i) => `${sourceHead(s)}\n${sourceText(s.snippet, excerpts[i])}`);
  return [
    `Web search results (retrieved ${today}):`,
    "",
    blocks.join("\n\n"),
    "",
    "Answer the question below directly and in full, using these results where they are relevant and your own knowledge otherwise.",
    "Your own knowledge may be out of date: for recent or current facts, trust the results over memory.",
    "Give each figure with its own source and the period it covers (a fiscal year is not a calendar year; a yearly figure is not a quarterly one). Never merge figures from different sources into one, and cite a source only for what it actually says.",
    "When the question sets a condition (one founder, a place, a year), list only the items the results show meet it, each once.",
    "Cite the sources you use inline as [1], [2] after the sentence they support. If the results disagree, say so and prefer the most recent. Do not list the sources again at the end.",
    "",
    `Question: ${question}`,
  ].join("\n");
}

/** The user's message with the pages they linked, numbered for citations. */
export function linksMessage(question: string, sources: SearchSource[], excerpts: string[], today: string): string {
  const blocks = sources.map(
    (s, i) => `[${s.n}] ${s.title}\nURL: ${s.url}\n${excerpts[i] || "(This page could not be read: it may need a login, block bots, or not be a web page.)"}`,
  );
  return [
    `Pages linked in the message below (fetched ${today}):`,
    "",
    blocks.join("\n\n"),
    "",
    "Answer the message below using these pages, and any files attached above. If a page could not be read, say so instead of guessing what it says.",
    "Cite the pages you use inline as [1], [2] after the sentence they support. Do not list them again at the end.",
    "",
    `Message: ${question}`,
  ].join("\n");
}

export const GROUNDED_MAX_TEMPERATURE = 0.3;

/**
 * Sampling for a reply grounded in search results or linked pages (llama-server fields; other
 * servers ignore them). The DRY repeat penalty is off: it penalizes repeating any phrase already in
 * the prompt, so the model was pushed away from copying the sources' names and numbers and made
 * them up instead (citation eval: answers from the sources 0.33 -> 0.67 with it off). A light
 * repeat penalty over the last tokens guards against loops instead, and the temperature is capped
 * so facts are copied rather than sampled.
 */
export function groundedSampling(temperature: unknown): { dry_multiplier: number; repeat_penalty: number; temperature: number } {
  const t = typeof temperature === "number" && Number.isFinite(temperature) ? temperature : GROUNDED_MAX_TEMPERATURE;
  return { dry_multiplier: 0, repeat_penalty: 1.05, temperature: Math.min(Math.max(t, 0), GROUNDED_MAX_TEMPERATURE) };
}
