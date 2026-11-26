import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import { decodeSearchBackend, SEARCH_BACKENDS, SEARCH_HEADER, type SearchBackend } from "@/lib/search/backends";
import type { Hit } from "@/lib/search/hits";

/**
 * Paid search APIs with the user's own key (docs/product/search.md#search-backends), in place of SearXNG. Each
 * backend's reply becomes the same hits SearXNG gives (title, url, content, publishedDate), so ranking, page reading
 * and citations work the same. The key comes with the request (lib/search/backends.ts) and is kept for that request
 * only, never logged, and these calls aren't counted on the System page (it records only our own servers).
 */

const store = new AsyncLocalStorage<SearchBackend | null>();

/** Runs `fn` with the request's search backend (none: SearXNG). */
export function withSearchBackend<T>(request: Request, fn: () => T): T {
  return store.run(decodeSearchBackend(request.headers.get(SEARCH_HEADER)), fn);
}

export const currentSearchBackend = (): SearchBackend | null => store.getStore() ?? null;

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
  body: Record<string, unknown>;
  hits: (json: unknown) => Hit[];
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Each backend's request for one query, and its reply as hits. Exported for tests through the real reply shapes. */
export function backendCall(b: SearchBackend, query: string, extra: Record<string, string> = {}): Call {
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
  }
}

/** One query through the user's backend. Errors say which backend and what to do, never the key. */
export async function backendSearch(b: SearchBackend, query: string, signal: AbortSignal, extra: Record<string, string> = {}): Promise<Hit[]> {
  const label = SEARCH_BACKENDS[b.kind].label;
  if (!take(b.key)) throw new Error(`${label}: more than ${BACKEND_SEARCHES_PER_MINUTE} searches in a minute; wait a moment.`);
  const call = backendCall(b, query, extra);
  const res = await fetch(call.url, {
    method: "POST",
    headers: { ...call.headers, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(call.body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (res.status === 401 || res.status === 403) throw new Error(`${label} refused the key. Check it in Settings → Tools → Search with.`);
  if (res.status === 402 || res.status === 429) throw new Error(`${label} is out of credits or rate-limited (${res.status}). Check your ${label} account.`);
  if (!res.ok) throw new Error(`${label} returned ${res.status}.`);
  return call.hits(await res.json()).filter((h) => !!h.url);
}
