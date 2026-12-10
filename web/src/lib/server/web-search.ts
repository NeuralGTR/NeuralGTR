import "server-only";

import { lookup } from "node:dns/promises";

import { ownWords } from "@/lib/chat/side-question";
import { htmlToText } from "@/lib/search/html";
import { autoDecision, parsePlan, planPrompt, searchAsTyped } from "@/lib/search/decide";
import { pageExcerpt } from "@/lib/search/links";
import { followUpPrompt, groundedMessage, linksMessage, parseQueries, queryPrompt, researchMessage, sourceText } from "@/lib/search/prompt";
import { sourceFigures, sourceNames } from "@/lib/search/verify";
import { freshness, freshParams, hitDate, rankHits, type Freshness, type Hit } from "@/lib/search/hits";
import { selectExcerpts } from "@/lib/search/rank";
import { checkUrl, isPublicIp } from "@/lib/search/url-guard";
import { surface } from "@/lib/surface";
import type { SearchInfo, SearchSource } from "@/types/chat";

import { SEARCH_CHARS, SEARCH_PAGES, SEARXNG_URL } from "./config";
import { timed } from "./health";
import { activeSearch, currentSearchBackend } from "./search-backends";
import { askModel } from "./models";
import { relayHosted, relayOn } from "./providers/relay";

/** Pages slower than this fall back to their search snippet; the reply waits on the slowest page. */
const PAGE_TIMEOUT_MS = 3500;
const PAGE_MAX_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = "Mozilla/5.0 (compatible; NeuralGTR-search/1.0)";

type SearxResult = Hit;

/** Dedupe key: same page whatever the encoding, fragment, "www." or trailing slash. */
const urlKey = (url: string) => {
  let u = url.replace(/#.*$/, "").replace(/\/$/, "").replace(/^https?:\/\/(www\.)?/, "").toLowerCase();
  try {
    u = decodeURI(u);
  } catch {}
  return u;
};

const timeout = (signal: AbortSignal, ms: number) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);

/** One short, non-streamed model call (query writing and the search decision). */
const ask = (prompt: string, model: string, signal: AbortSignal) => askModel(model, prompt, timeout(signal, 20_000));

/** `on`: always search. `auto`: GTR decides (rules first, then the model). `research`: deep research. */
export type SearchMode = "on" | "auto" | "research";

/**
 * Decides whether to search and with which queries; null means answer without
 * searching. A failed model call falls back to searching the question itself
 * (`on`, or rules said search) or to not searching (`auto` when unsure).
 */
export async function planSearch(
  mode: SearchMode,
  question: string,
  context: string,
  model: string,
  signal: AbortSignal,
): Promise<string[] | null> {
  const today = new Date().toISOString().slice(0, 10);
  const input = (context ? `${context}\n\n${question}` : question).slice(-1500);
  // A quoted reply is what the user asks about; only their own words decide (a quote alone doesn't search).
  const decision = mode === "auto" ? autoDecision(ownWords(question), today) : "search";
  if (decision === "skip") return null;
  if (decision === "search" && searchAsTyped(question, context)) return parseQueries("", question);
  try {
    if (decision === "ask") return parsePlan(await ask(planPrompt(question.slice(-600), today, context), model, signal), question, context, today);
    return parseQueries(await ask(queryPrompt(input, today), model, signal), question, context, today);
  } catch (e) {
    if (signal.aborted) throw e;
    return decision === "ask" ? null : parseQueries("", question);
  }
}

/** One query: through the user's own search backend (an API or their SearXNG) when the request names one, otherwise ours. */
async function searx(query: string, signal: AbortSignal, extra: Record<string, string> = {}): Promise<SearxResult[]> {
  const active = currentSearchBackend();
  if (active) return activeSearch(active, query, signal, extra);
  return (await searchesThroughService()) ? serviceSearch(query, signal, extra) : ownSearch(query, signal, extra);
}

/**
 * Whether this request's searches go to the NeuralGTR service: the desktop app's, which has no search server of its own,
 * unless the user chose an engine, set NEURALGTR_SEARXNG_URL or runs a SearXNG on this computer's default port
 * (docs/product/search.md#in-the-desktop-app). The reply says so.
 */
export const searchesThroughService = async (): Promise<boolean> =>
  surface() === "desktop" && !currentSearchBackend() && !process.env.NEURALGTR_SEARXNG_URL?.trim() && relayOn() && !(await searxngHere());

/** Whether a SearXNG answers on this computer's default port: `/healthz` says OK, which nothing else on that port does. Asked again after a minute. */
let here: { at: number; answer: Promise<boolean> } | null = null;
function searxngHere(): Promise<boolean> {
  if (!here || Date.now() - here.at > 60_000) {
    const answer = fetch(`${SEARXNG_URL}/healthz`, { signal: AbortSignal.timeout(500), redirect: "error" })
      .then(async (r) => r.ok && (await r.text()).trim() === "OK")
      .catch(() => false);
    here = { at: Date.now(), answer };
  }
  return here.answer;
}

/** What the service answers to a desktop app's search (app/api/hosted/v1/search). */
export interface HostedSearch {
  hits: SearxResult[];
}

/** A failure that already says what happened and what to do, shown as it is. */
class SearchNotice extends Error {}

async function serviceSearch(query: string, signal: AbortSignal, extra: Record<string, string>): Promise<SearxResult[]> {
  let res: Response;
  try {
    res = await relayHosted("search", { query, extra }, timeout(signal, 20_000));
  } catch (e) {
    if (signal.aborted) throw e;
    throw new SearchNotice("Couldn't search: NeuralGTR's web search can't be reached. Check your internet connection, or choose another engine in Settings → Tools → Search with.");
  }
  const data = (await res.json().catch(() => null)) as (Partial<HostedSearch> & { error?: unknown }) | null;
  if (res.ok && Array.isArray(data?.hits)) return data.hits.filter((h) => !!h && typeof h.url === "string");
  throw new SearchNotice(typeof data?.error === "string" ? data.error : "NeuralGTR's web search isn't answering. Try again in a moment, or choose another engine in Settings → Tools → Search with.");
}

/** One query to this server's own SearXNG. */
export async function ownSearch(query: string, signal: AbortSignal, extra: Record<string, string> = {}): Promise<SearxResult[]> {
  const url = `${SEARXNG_URL}/search?${new URLSearchParams({ q: query, format: "json", ...extra })}`;
  const res = await timed("search", SEARXNG_URL, () => fetch(url, { signal: timeout(signal, 10_000), headers: { Accept: "application/json" } }), signal);
  if (!res.ok) throw new Error(`SearXNG returned ${res.status}`);
  return ((await res.json()) as { results?: SearxResult[] }).results ?? [];
}

/**
 * A failed search, in words. The user's own backend says what it said (bad key, no credits, SearXNG unreachable).
 * Ours depends on who runs this server: the desktop app's is the service, whose own words are shown, or a SearXNG on
 * this computer; a hosted server says try again or pick another; local development says how to start SearXNG.
 */
function unreachable(e: unknown): Error {
  if ((currentSearchBackend() || e instanceof SearchNotice) && e instanceof Error) return e;
  const elsewhere = "Settings → Tools → Search with";
  switch (surface()) {
    case "desktop":
      return new Error(
        `The search engine on this computer isn't answering. Check it, or choose how to search in ${elsewhere}.`,
      );
    default:
      // Only the local default gets the address and how to start it. A configured one is a hosted server's, and its
      // address carries a secret path (docs/operations/hosting.md#the-searxng-vm), so it never reaches a user.
      if (surface() === "app" || process.env.NEURALGTR_SEARXNG_URL?.trim()) {
        return new Error(`The search engine isn't answering. Try again in a moment, or choose another one in ${elsewhere}.`);
      }
      return new Error(`Search engine unreachable at ${SEARXNG_URL}. Start it with \`docker compose -f deploy/searxng/docker-compose.yml up -d\`, or choose another one in ${elsewhere}.`);
  }
}

/** Fetches a public web page as text (and its title), re-checking every redirect hop against the SSRF guard. */
async function fetchPage(raw: string, signal: AbortSignal, timeoutMs = PAGE_TIMEOUT_MS): Promise<{ title: string; text: string } | null> {
  let target = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = checkUrl(target);
    if (!url) return null;
    const addrs = await lookup(url.hostname, { all: true }).catch(() => []);
    if (!addrs.length || !addrs.every((a) => isPublicIp(a.address))) return null;
    const res = await fetch(url, {
      redirect: "manual",
      signal: timeout(signal, timeoutMs),
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain;q=0.9" },
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel();
      if (!next) return null;
      target = new URL(next, url).toString();
      continue;
    }
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !res.body || !/text\/html|text\/plain|xhtml/.test(type)) {
      await res.body?.cancel();
      return null;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < PAGE_MAX_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    await reader.cancel().catch(() => {});
    const body = new TextDecoder().decode(Buffer.concat(chunks));
    return type.includes("text/plain") ? { title: "", text: body } : htmlToText(body);
  }
  return null;
}

export interface SearchResult {
  info: SearchInfo;
  /** The user's message rewritten with numbered sources and citation instructions. */
  content: string;
}

/**
 * Messages the user sends while the search runs (steering, lib/server/replies.ts `openSteering`): each call returns
 * the ones that came since the last. The search takes them between steps and searches what they ask as well; the
 * chat route adds them after the grounded message for the model to answer.
 */
export type Steer = () => string[];

/** Steering messages searched as typed (they are the user's words, often a correction: "only 2025", "also X"). */
const steerQueries = (texts: string[]) => texts.map((t) => t.replace(/\s+/g, " ").trim().slice(0, 200)).filter(Boolean);

/** The question with the steering messages after it, for ranking passages and writing follow-up queries. */
const steered = (question: string, texts: string[]) =>
  texts.length ? `${question}\nThe user added while you searched:\n${texts.map((t) => `- ${t}`).join("\n")}` : question;

/** Candidates considered per page read: the ranking picks the best of a wider pool. */
const POOL = 3;

/**
 * Searches `queries` and returns the best new hits (not in `seen`), deduped by URL. When the
 * question is about something current, the first query also runs restricted to recent pages
 * (news for "today"/"this week" questions), and newer pages rank higher (`rankHits`).
 */
async function gather(
  queries: string[],
  signal: AbortSignal,
  seen: Set<string>,
  limit: number,
  question: string,
  today: string,
): Promise<SearxResult[]> {
  const fresh: Freshness = freshness(question, today);
  const params = freshParams(fresh);
  const runs = [...(params ? [searx(queries[0], signal, params)] : []), ...queries.map((q) => searx(q, signal))];
  const settled = await Promise.allSettled(runs);
  if (settled.every((r) => r.status === "rejected")) throw unreachable((settled[0] as PromiseRejectedResult).reason);
  // Each hit keeps its best position in any list; dedupe by URL.
  const lists = settled.map((r) => (r.status === "fulfilled" ? r.value : []));
  const pool = new Map<string, { hit: SearxResult; rank: number }>();
  for (const list of lists) {
    list.forEach((hit, rank) => {
      const key = hit?.url && urlKey(hit.url);
      if (!hit?.url || !key || seen.has(key) || !checkUrl(hit.url)) return;
      const had = pool.get(key);
      if (!had || rank < had.rank) pool.set(key, { hit: had?.hit.publishedDate ? had.hit : hit, rank });
    });
  }
  const candidates = [...pool.values()].sort((a, b) => a.rank - b.rank).slice(0, limit * POOL);
  const hits = rankHits(candidates, question, today, fresh, limit);
  for (const h of hits) seen.add(urlKey(h.url as string));
  return hits;
}

const toSources = (hits: SearxResult[], from = 1): SearchSource[] =>
  hits.map((h, i) => ({
    n: from + i,
    title: (h.title || h.url || "").trim(),
    url: h.url as string,
    snippet: (h.content ?? "").trim(),
    ...(hitDate(h) ? { published: hitDate(h) } : {}),
  }));

/** Records the numbers and names each source showed the model, so the reply can be checked (lib/search/verify.ts). */
function withFigures(sources: SearchSource[], excerpts: string[]): SearchSource[] {
  return sources.map((s, i) => {
    const text = `${s.title}\n${sourceText(s.snippet, excerpts[i])}`;
    return { ...s, figures: sourceFigures(text), names: sourceNames(text) };
  });
}

/** Each source's page text (its search snippet when the page can't be read). */
async function readPages(sources: SearchSource[], signal: AbortSignal): Promise<string[]> {
  const pages = await Promise.all(sources.map((s) => fetchPage(s.url, signal).catch(() => null)));
  if (signal.aborted) throw new Error("aborted");
  return pages.map((p, i) => p?.text || sources[i].snippet);
}

/**
 * NeuralGTR's search layer on top of SearXNG: search the planned queries, fetch the top
 * pages, rank their passages against the question, and ground the message in them.
 */
export async function webSearch(
  question: string,
  queries: string[],
  signal: AbortSignal,
  onProgress: (info: SearchInfo) => void,
  steer: Steer = () => [],
): Promise<SearchResult> {
  const today = new Date().toISOString().slice(0, 10);
  onProgress({ status: "searching", queries });
  const seen = new Set<string>();
  const sources = toSources(await gather(queries, signal, seen, SEARCH_PAGES, question, today));
  // A message sent while it searched: search what it asks too, before reading the pages.
  const steers = steer();
  if (steers.length) {
    const more = steerQueries(steers).filter((q) => !queries.some((f) => f.toLowerCase() === q.toLowerCase()));
    queries = [...queries, ...more];
    onProgress({ status: "searching", queries, sources });
    if (more.length) sources.push(...toSources(await gather(more, signal, seen, SEARCH_PAGES, steered(question, steers), today), sources.length + 1));
  }
  if (!sources.length) return { info: { status: "done", queries, sources }, content: question };
  onProgress({ status: "reading", queries, sources });
  const docs = await readPages(sources, signal);
  const excerpts = selectExcerpts(docs, `${steered(question, steers)} ${queries.join(" ")}`, SEARCH_CHARS);
  return {
    info: { status: "done", queries, sources: withFigures(sources, excerpts) },
    content: groundedMessage(question, sources, excerpts, today),
  };
}

/** Pages read per research round. */
const RESEARCH_PAGES = 6;

/**
 * Deep research: a first round of searches, then follow-up queries GTR writes for what the
 * results missed, then a long report grounded in every page read (up to `chars` of excerpts).
 */
export async function deepResearch(
  question: string,
  context: string,
  model: string,
  chars: number,
  signal: AbortSignal,
  onProgress: (info: SearchInfo) => void,
  steer: Steer = () => [],
): Promise<SearchResult> {
  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set<string>();
  const steers: string[] = [];
  const first = (await planSearch("on", question, context, model, signal)) ?? [question];
  onProgress({ status: "searching", queries: first, research: true, round: 1 });
  const sources = toSources(await gather(first, signal, seen, RESEARCH_PAGES, question, today));
  onProgress({ status: "reading", queries: first, sources, research: true, round: 1 });
  const docs = await readPages(sources, signal);

  let queries = first;
  let round = 1;
  /** One more round of `more` (deduped against what was searched), its pages added to the report's. */
  const searchMore = async (more: string[], asked: string) => {
    more = more.filter((q) => !queries.some((f) => f.toLowerCase() === q.toLowerCase()));
    if (!more.length) return;
    queries = [...queries, ...more];
    round++;
    onProgress({ status: "searching", queries, sources, research: true, round });
    const extra = toSources(await gather(more, signal, seen, RESEARCH_PAGES, asked, today), sources.length + 1);
    onProgress({ status: "reading", queries, sources: [...sources, ...extra], research: true, round });
    docs.push(...(await readPages(extra, signal)));
    sources.push(...extra);
  };
  try {
    // Messages sent during the first round steer the follow-up queries.
    steers.push(...steer());
    const asked = steered(question, steers);
    const found = sources.map((s, i) => `- ${s.title}: ${docs[i].replace(/\s+/g, " ").slice(0, 300)}`).join("\n");
    const raw = await ask(followUpPrompt(asked, first, found || "(nothing)", today), model, signal);
    const more = parseQueries(raw, question, `${context}\n${found}`, today).slice(1);
    await searchMore([...steerQueries(steers), ...more], asked);
  } catch (e) {
    if (signal.aborted) throw e;
    // The follow-up round is a bonus: report on the first round's pages.
  }
  // Messages sent during the follow-up round get a round of their own.
  const late = steer();
  if (late.length) {
    steers.push(...late);
    try {
      await searchMore(steerQueries(late), steered(question, steers));
    } catch (e) {
      if (signal.aborted) throw e;
    }
  }
  const info: SearchInfo = { status: "done", queries, sources, research: true };
  if (!sources.length) return { info, content: question };
  const excerpts = selectExcerpts(docs, `${steered(question, steers)} ${queries.join(" ")}`, chars);
  return { info: { ...info, sources: withFigures(sources, excerpts) }, content: researchMessage(question, sources, excerpts, today) };
}

/**
 * Reads the pages the user linked (the SSRF-guarded fetcher, as for search results) and
 * grounds the message in them: up to `chars` characters, split evenly between the pages.
 */
export async function readLinks(
  question: string,
  urls: string[],
  chars: number,
  signal: AbortSignal,
  onProgress: (info: SearchInfo) => void,
): Promise<SearchResult> {
  const today = new Date().toISOString().slice(0, 10);
  const pending: SearchSource[] = urls.map((url, i) => ({ n: i + 1, title: url, url, snippet: "" }));
  onProgress({ status: "reading", links: true, sources: pending });
  const pages = await Promise.all(urls.map((u) => fetchPage(u, signal).catch(() => null)));
  if (signal.aborted) throw new Error("aborted");
  const sources = pending.map((s, i) => ({ ...s, title: pages[i]?.title || s.url, snippet: pages[i]?.text.slice(0, 200) ?? "" }));
  const per = Math.floor(chars / urls.length);
  const excerpts = pages.map((p) =>
    p?.text.trim() ? pageExcerpt(p.text, per, (rest, budget) => selectExcerpts([rest], question, budget)[0]) : "",
  );
  return { info: { status: "done", links: true, sources: withFigures(sources, excerpts) }, content: linksMessage(question, sources, excerpts, today) };
}

// ---------------------------------------------------------------------------------------------
// The web tools a model calls itself (lib/tools/web-tools.ts, api/tools): plain text results.

/** `web_search`: the top results for one query, numbered, with their snippets and dates. */
export async function searchTool(query: string, signal: AbortSignal, limit = 8): Promise<string> {
  const q = query.trim().slice(0, 300);
  if (!q) throw new Error("query is empty.");
  let hits: SearxResult[];
  try {
    hits = await searx(q, signal);
  } catch (e) {
    throw unreachable(e);
  }
  const seen = new Set<string>();
  const top = hits.filter((h) => h.url && checkUrl(h.url) && !seen.has(urlKey(h.url)) && seen.add(urlKey(h.url))).slice(0, limit);
  if (!top.length) return `No results for "${q}".`;
  return top
    .map((h, i) => {
      const date = hitDate(h);
      return `[${i + 1}] ${(h.title || h.url || "").trim()}\n${h.url}${date ? ` (${date})` : ""}\n${(h.content ?? "").trim().slice(0, 400)}`;
    })
    .join("\n\n");
}

/** `fetch_url`: a public page as text (SSRF-guarded like every fetch here), cut to `maxChars`. */
export async function fetchTool(url: string, signal: AbortSignal, maxChars = 20_000): Promise<string> {
  if (!checkUrl(url)) throw new Error("Only public http(s) addresses can be read.");
  const page = await fetchPage(url, signal, 15_000).catch(() => null);
  if (!page || !page.text.trim()) throw new Error(`Couldn't read ${url} (not a public text or HTML page, or it didn't answer).`);
  const text = page.text.replace(/\n{3,}/g, "\n\n").trim();
  const cut = text.length > maxChars ? `${text.slice(0, maxChars)}\n[page cut at ${maxChars} characters]` : text;
  return `${page.title ? `Title: ${page.title}\n` : ""}URL: ${url}\n\n${cut}`;
}
