import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import { decodeSearchBackend, SEARCH_BACKENDS, SEARCH_HEADER, type SearchBackend } from "@/lib/search/backends";
import type { Hit } from "@/lib/search/hits";

import { checkEndpoint, EndpointError } from "./providers/endpoint";
import { relayJson } from "./providers/relay";

/**
 * Paid search APIs with the user's own key, or the user's own SearXNG (docs/product/search.md#search-backends), in
 * place of ours. Each backend's reply becomes the same hits SearXNG gives (title, url, content, publishedDate), so ranking, page reading
 * and citations work the same. The key comes with the request (lib/search/backends.ts) and is kept for that request
 * only, never logged, and these calls aren't counted on the System page (it records only our own servers).
 */

/**
 * The request's search engine: this device's (the header), else the account's (signed in here, or in NeuralGTR Desktop
 * the service through the relay, which searches with the key there), else none (SearXNG).
 */
export type ActiveSearch = { backend: SearchBackend } | { relay: true } | null;

const store = new AsyncLocalStorage<ActiveSearch>();

/**
 * Runs `fn` with the request's search engine. `account` is asked only when the request names none: the account's
 * engine (null for none), or "relay" when the account keeps one that the service must use.
 */
export async function withSearchBackend<T>(request: Request, fn: () => T | Promise<T>, account?: () => Promise<SearchBackend | "relay" | null>): Promise<T> {
  const own = decodeSearchBackend(request.headers.get(SEARCH_HEADER));
  const fallback = own ? null : ((await account?.().catch(() => null)) ?? null);
  const active: ActiveSearch = own ? { backend: own } : fallback === "relay" ? { relay: true } : fallback ? { backend: fallback } : null;
  return store.run(active, fn);
}

/** Runs `fn` with `backend` as the search engine, for work with no request behind it (a scheduled chat). */
export const withSearchEngine = <T>(backend: SearchBackend | null, fn: () => T | Promise<T>): Promise<T> => Promise.resolve(store.run(backend ? { backend } : null, fn));

export const currentSearchBackend = (): ActiveSearch => store.getStore() ?? null;

/** One query through the request's engine (there is one: see currentSearchBackend). */
export async function activeSearch(active: NonNullable<ActiveSearch>, query: string, signal: AbortSignal, extra: Record<string, string> = {}): Promise<Hit[]> {
  if ("backend" in active) return backendSearch(active.backend, query, signal, extra);
  return (await relayJson<{ hits: Hit[] }>({ op: "search", query, extra }, AbortSignal.any([signal, AbortSignal.timeout(20_000)]))).hits;
}

/**
 * At most this many searches a minute per key, in this server process: deep research makes a dozen at most, so this
 * only stops a loop or a bug from running up the user's bill.
 */
export const BACKEND_SEARCHES_PER_MINUTE = 40;
const recent = new Map<string, number[]>();

function take(key: string, now = Date.now()): boolean {
  const id = createHash("sha256").update(key).digest("hex").slice(0, 16);
  const times = (recent.get(id) ?? []).filter((t) => now - t < 60_000);
  if (times.length >= BACKEND_SEARCHES_PER_MINUTE) {
    recent.set(id, times);
    return false;
  }
  times.push(now);
  recent.set(id, times);
  if (recent.size > 1000) recent.delete(recent.keys().next().value!);
  return true;
}

/** SearXNG's freshness parameters (lib/search/hits.ts `freshParams`) in each backend's terms. */
interface Fresh {
  news: boolean;
  /** day | week | month | year */
  range?: string;
}
const freshOf = (extra: Record<string, string>): Fresh => ({ news: extra.categories === "news", range: extra.time_range });
const RANGE_DAYS: Record<string, number> = { day: 1, week: 7, month: 31, year: 366 };
const since = (range: string | undefined) => (range && RANGE_DAYS[range] ? new Date(Date.now() - RANGE_DAYS[range] * 86_400_000).toISOString() : undefined);

interface Call {
  url: string;
  headers: Record<string, string>;
  /** Sent as JSON with POST; without one the call is a GET with the query in `url`. */
  body?: Record<string, unknown>;
  hits: (json: unknown) => Hit[];
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Each backend's request for one query, and its reply as hits. Exported for tests through the real reply shapes. */
export function backendCall(b: Extract<SearchBackend, { key: string }>, query: string, extra: Record<string, string> = {}): Call {
  const fresh = freshOf(extra);
  const bearer = { Authorization: `Bearer ${b.key}` };
  switch (b.kind) {
    case "exa":
      return {
        url: "https://api.exa.ai/search",
        headers: { "x-api-key": b.key },
        body: { query, numResults: 10, type: "auto", contents: { highlights: { maxCharacters: 500 } }, ...(fresh.news ? { category: "news" } : {}), ...(since(fresh.range) ? { startPublishedDate: since(fresh.range) } : {}) },
        hits: (j) =>
          list((j as { results?: unknown }).results).map((r) => ({
            url: str(r.url),
            title: str(r.title) ?? "",
            content: (Array.isArray(r.highlights) ? r.highlights.filter((h) => typeof h === "string").join(" … ") : str(r.text)) ?? "",
            publishedDate: str(r.publishedDate),
          })),
      };
    case "tavily":
      return {
        url: "https://api.tavily.com/search",
        headers: bearer,
        body: { query, max_results: 10, search_depth: "basic", topic: fresh.news ? "news" : "general", ...(fresh.range ? { time_range: fresh.range } : {}) },
        hits: (j) => list((j as { results?: unknown }).results).map((r) => ({ url: str(r.url), title: str(r.title) ?? "", content: str(r.content) ?? "", publishedDate: str(r.published_date) })),
      };
    case "firecrawl":
      return {
        url: "https://api.firecrawl.dev/v2/search",
        headers: bearer,
        body: { query: query.slice(0, 500), limit: 10, sources: [fresh.news ? "news" : "web"], ...(fresh.range ? { tbs: `qdr:${fresh.range[0]}` } : {}) },
        hits: (j) => {
          const data = (j as { data?: { web?: unknown; news?: unknown } }).data ?? {};
          return [...list(data.web), ...list(data.news)].map((r) => ({ url: str(r.url), title: str(r.title) ?? "", content: str(r.description) ?? str(r.snippet) ?? "", publishedDate: str(r.date) }));
        },
      };
    case "parallel":
      return {
        url: "https://api.parallel.ai/v1/search",
        headers: { "x-api-key": b.key },
        body: { search_queries: [query], objective: query, mode: "fast", max_chars_total: 10_000, advanced_settings: { max_results: 10, ...(since(fresh.range) ? { source_policy: { after_date: since(fresh.range)!.slice(0, 10) } } : {}) } },
        hits: (j) =>
          list((j as { results?: unknown }).results).map((r) => ({
            url: str(r.url),
            title: str(r.title) ?? "",
            content: (Array.isArray(r.excerpts) ? r.excerpts.filter((x) => typeof x === "string").join(" … ") : "").slice(0, 600),
            publishedDate: str(r.publish_date),
          })),
      };
    case "brave": {
      const freshness = fresh.range ? { day: "pd", week: "pw", month: "pm", year: "py" }[fresh.range] : undefined;
      return {
        url: `https://api.search.brave.com/res/v1/${fresh.news ? "news" : "web"}/search?${new URLSearchParams({ q: query.slice(0, 400), count: "10", ...(freshness ? { freshness } : {}) })}`,
        headers: { "X-Subscription-Token": b.key },
        hits: (j) => {
          const o = j as { results?: unknown; web?: { results?: unknown } };
          return list(o.web?.results ?? o.results).map((r) => ({ url: str(r.url), title: str(r.title) ?? "", content: str(r.description) ?? "", publishedDate: str(r.page_age) ?? str(r.age) }));
        },
      };
    }
    case "serper":
      return {
        url: `https://google.serper.dev/${fresh.news ? "news" : "search"}`,
        headers: { "X-API-KEY": b.key },
        body: { q: query, num: 10, ...(fresh.range ? { tbs: `qdr:${fresh.range[0]}` } : {}) },
        hits: (j) => {
          const o = j as { organic?: unknown; news?: unknown };
          return [...list(o.organic), ...list(o.news)].map((r) => ({ url: str(r.link), title: str(r.title) ?? "", content: str(r.snippet) ?? "", publishedDate: str(r.date) }));
        },
      };
    case "jina":
      return {
        url: `https://s.jina.ai/?${new URLSearchParams({ q: query.slice(0, 500) })}`,
        // Only the result list: the pages themselves are read later, by fetch_url, as for every engine.
        headers: { ...bearer, "X-Respond-With": "no-content" },
        hits: (j) => list((j as { data?: unknown }).data).map((r) => ({ url: str(r.url), title: str(r.title) ?? "", content: str(r.description) ?? str(r.content) ?? "", publishedDate: str(r.date) })),
      };
    case "linkup":
      return {
        url: "https://api.linkup.so/v1/search",
        headers: bearer,
        body: { q: query, depth: "standard", outputType: "searchResults", ...(since(fresh.range) ? { fromDate: since(fresh.range)!.slice(0, 10) } : {}) },
        hits: (j) => list((j as { results?: unknown }).results).map((r) => ({ url: str(r.url), title: str(r.name) ?? "", content: (str(r.content) ?? "").slice(0, 600) })),
      };
    case "perplexity":
      return {
        url: "https://api.perplexity.ai/search",
        headers: bearer,
        body: { query, max_results: 10, ...(fresh.range ? { search_recency_filter: fresh.range } : {}) },
        hits: (j) => list((j as { results?: unknown }).results).map((r) => ({ url: str(r.url), title: str(r.title) ?? "", content: (str(r.snippet) ?? "").slice(0, 600), publishedDate: str(r.date) })),
      };
    case "kagi":
      return {
        url: `https://kagi.com/api/v0/search?${new URLSearchParams({ q: query.slice(0, 400), limit: "10" })}`,
        headers: { Authorization: `Bot ${b.key}` },
        // t: 0 is a result; 1 is a list of related searches.
        hits: (j) => list((j as { data?: unknown }).data).filter((r) => r.t === 0).map((r) => ({ url: str(r.url), title: str(r.title) ?? "", content: str(r.snippet) ?? "", publishedDate: str(r.published) })),
      };
  }
}

/**
 * One query to the user's own SearXNG. Its address is the user's choice, so it goes through the endpoint guard
 * (public addresses only, unless this server runs for one person: the desktop app, `ngtr`, NEURALGTR_LOCAL_PROVIDERS)
 * and a redirect isn't followed. No per-minute cap: nothing is billed, and the routes' own limits apply. Not counted
 * on the System page, which records only our own servers.
 */
async function searxngSearch(base: string, query: string, signal: AbortSignal, extra: Record<string, string>): Promise<Hit[]> {
  const host = new URL(base).host;
  const fix = "Check it in Settings → Tools → Search with.";
  let url: URL;
  try {
    url = await checkEndpoint(`${base}/search?${new URLSearchParams({ q: query, format: "json", ...extra })}`, "search");
  } catch (e) {
    throw new Error(e instanceof EndpointError ? `${e.message} ${fix}` : `Couldn't check the SearXNG address ${host}. ${fix}`);
  }
  let res: Response;
  try {
    res = await fetch(url, { redirect: "manual", headers: { Accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new Error(`Couldn't reach your SearXNG at ${host}. Check that it's running, or change the address in Settings → Tools → Search with.`);
  }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new Error(`Your SearXNG at ${host} answered with a redirect, which isn't followed. ${fix}`);
  }
  // SearXNG answers 403 when JSON output is off (its default), 429 when its bot limiter blocks the server.
  if (res.status === 403) throw new Error(`Your SearXNG at ${host} refused JSON results (403). Add json to search.formats in its settings.yml.`);
  if (res.status === 429) throw new Error(`Your SearXNG at ${host} is rate-limiting searches (429). Turn off its limiter (server.limiter in settings.yml) or wait a moment.`);
  if (!res.ok) throw new Error(`Your SearXNG at ${host} returned ${res.status}.`);
  const json = (await res.json().catch(() => null)) as { results?: unknown } | null;
  if (!json || !Array.isArray(json.results)) throw new Error(`Your SearXNG at ${host} didn't answer with search results. ${fix}`);
  return (json.results as Hit[]).filter((h) => !!h && typeof h.url === "string");
}

/** One query through the user's backend. Errors say which backend and what to do, never the key. */
export async function backendSearch(b: SearchBackend, query: string, signal: AbortSignal, extra: Record<string, string> = {}): Promise<Hit[]> {
  if (b.kind === "searxng") return searxngSearch(b.url, query, signal, extra);
  const label = SEARCH_BACKENDS[b.kind].label;
  if (!take(b.key)) throw new Error(`${label}: more than ${BACKEND_SEARCHES_PER_MINUTE} searches in a minute; wait a moment.`);
  const call = backendCall(b, query, extra);
  const res = await fetch(call.url, {
    method: call.body ? "POST" : "GET",
    headers: { ...call.headers, ...(call.body ? { "Content-Type": "application/json" } : {}), Accept: "application/json" },
    ...(call.body ? { body: JSON.stringify(call.body) } : {}),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  // Brave answers a key it doesn't know with 422.
  if (res.status === 401 || res.status === 403 || (b.kind === "brave" && res.status === 422)) throw new Error(`${label} refused the key. Check it in Settings → Tools → Search with.`);
  if (res.status === 402 || res.status === 429) throw new Error(`${label} is out of credits or rate-limited (${res.status}). Check your ${label} account.`);
  if (!res.ok) throw new Error(`${label} returned ${res.status}.`);
  return call.hits(await res.json()).filter((h) => !!h.url);
}
