import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/tools/route";
import { decodeSearchBackend, encodeSearchBackend, normalizeSearxngUrl, SEARCH_HEADER, type SearchBackend } from "@/lib/search/backends";

import { resetRateLimitsForTests } from "./accounts/http";
import { resetDatabaseForTests } from "./accounts/db";
import { BACKEND_SEARCHES_PER_MINUTE, backendCall } from "./search-backends";

/** Each backend's reply as its docs show it, cut to the fields that matter. */
const REPLIES: Record<Exclude<SearchBackend["kind"], "searxng">, unknown> = {
  exa: { results: [{ title: "Exa page", url: "https://a.example/1", publishedDate: "2026-11-20T10:00:00.000Z", highlights: ["first bit", "second bit"] }] },
  tavily: { results: [{ title: "Tavily page", url: "https://a.example/2", content: "a snippet", published_date: "2026-11-21" }] },
  firecrawl: { success: true, data: { web: [{ title: "Firecrawl page", url: "https://a.example/3", description: "a description" }] } },
  parallel: { search_id: "s", results: [{ url: "https://a.example/4", title: "Parallel page", publish_date: "2026-11-22", excerpts: ["an excerpt"] }] },
  // The tests ask for news, so Brave's and Serper's news replies.
  brave: { type: "news", results: [{ title: "Brave page", url: "https://a.example/5", description: "a description", page_age: "2026-11-23T08:00:00" }] },
  serper: { news: [{ title: "Serper page", link: "https://a.example/6", snippet: "a snippet", date: "2026-11-24" }] },
  jina: { code: 200, data: [{ title: "Jina page", url: "https://a.example/7", description: "a description", date: "2026-11-25" }] },
  linkup: { results: [{ type: "text", name: "Linkup page", url: "https://a.example/8", content: "some content" }] },
  perplexity: { results: [{ title: "Perplexity page", url: "https://a.example/9", snippet: "a snippet", date: "2026-11-26" }] },
  kagi: { data: [{ t: 0, url: "https://a.example/0", title: "Kagi page", snippet: "a snippet", published: "2026-11-27T00:00:00Z" }, { t: 1, list: ["related"] }] },
};

const toolCall = (backend: SearchBackend | null, query: string) =>
  POST(
    new Request("http://localhost/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(backend ? { [SEARCH_HEADER]: encodeSearchBackend(backend) } : {}) },
      body: JSON.stringify({ tool: "web_search", args: { query } }),
    }),
  );

describe("search backends", () => {
  // The route's sign-in gate uses the accounts database (in memory in tests) and its per-minute limits.
  beforeEach(async () => {
    await resetDatabaseForTests();
    resetRateLimitsForTests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("carries only a well-formed backend in the header; anything else means SearXNG", () => {
    const b: SearchBackend = { kind: "tavily", key: "tvly-abc" };
    expect(decodeSearchBackend(encodeSearchBackend(b))).toEqual(b);
    expect(decodeSearchBackend(encodeSearchBackend({ kind: "bing", key: "k" } as unknown as SearchBackend))).toBeNull();
    expect(decodeSearchBackend(encodeSearchBackend({ kind: "exa", key: "has space" }))).toBeNull();
    expect(decodeSearchBackend("%%%")).toBeNull();
    expect(decodeSearchBackend(null)).toBeNull();
  });

  it.each(Object.keys(REPLIES) as (keyof typeof REPLIES)[])("%s: sends the key its way and turns the reply into hits", (kind) => {
    const call = backendCall({ kind, key: "KEY" }, "rust release", { categories: "news", time_range: "week" });
    expect(JSON.stringify(call.headers)).toContain("KEY");
    expect(JSON.stringify(call.body ?? {}) + call.url).not.toContain("KEY");
    const [hit] = call.hits(REPLIES[kind]);
    expect(hit.url).toMatch(/^https:\/\/a\.example\/\d$/);
    expect(hit.title).toMatch(/page$/);
    if (kind !== "firecrawl" && kind !== "linkup") expect(hit.publishedDate).toMatch(/^2026-11-2/);
    // A reply that isn't the expected shape gives no hits rather than throwing.
    expect(call.hits({ unexpected: true })).toEqual([]);
  });

  it("asks each backend for recent pages the way it takes them", () => {
    const fresh = { categories: "news", time_range: "week" };
    expect(backendCall({ kind: "tavily", key: "k" }, "q", fresh).body).toMatchObject({ topic: "news", time_range: "week" });
    expect(backendCall({ kind: "firecrawl", key: "k" }, "q", fresh).body).toMatchObject({ sources: ["news"], tbs: "qdr:w" });
    expect(backendCall({ kind: "exa", key: "k" }, "q", fresh).body).toMatchObject({ category: "news" });
    expect(backendCall({ kind: "brave", key: "k" }, "q", fresh).url).toBe("https://api.search.brave.com/res/v1/news/search?q=q&count=10&freshness=pw");
    expect(backendCall({ kind: "brave", key: "k" }, "q").url).toBe("https://api.search.brave.com/res/v1/web/search?q=q&count=10");
    expect(backendCall({ kind: "serper", key: "k" }, "q", fresh)).toMatchObject({ url: "https://google.serper.dev/news", body: { tbs: "qdr:w" } });
    expect(backendCall({ kind: "perplexity", key: "k" }, "q", fresh).body).toMatchObject({ search_recency_filter: "week" });
    expect(String(backendCall({ kind: "linkup", key: "k" }, "q", fresh).body?.fromDate)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(String(backendCall({ kind: "exa", key: "k" }, "q", fresh).body?.startPublishedDate)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(backendCall({ kind: "tavily", key: "k" }, "q").body).toMatchObject({ topic: "general" });
  });

  it("web_search goes to the request's backend with its key, and says plainly when the key is refused", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    let status = 200;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
      return status === 200 ? Response.json(REPLIES.tavily) : new Response("no", { status });
    });
    const ok = (await (await toolCall({ kind: "tavily", key: "tvly-good" }, "rust release")).json()) as { output: string };
    expect(ok.output).toContain("Tavily page");
    expect(ok.output).toContain("https://a.example/2 (2026-11-21)");
    expect(seen).toEqual([{ url: "https://api.tavily.com/search", auth: "Bearer tvly-good" }]);
    status = 401;
    const refused = (await (await toolCall({ kind: "tavily", key: "tvly-bad" }, "rust")).json()) as { output: string; failed: boolean };
    expect(refused.failed).toBe(true);
    expect(refused.output).toContain("Tavily refused the key");
    expect(refused.output).not.toContain("tvly-bad");
  });

  it("stops a runaway loop at the per-minute cap for a key", async () => {
    vi.stubGlobal("fetch", async () => Response.json(REPLIES.exa));
    const b: SearchBackend = { kind: "exa", key: "exa-cap-test" };
    for (let i = 0; i < BACKEND_SEARCHES_PER_MINUTE; i++) expect(((await (await toolCall(b, `q${i}`)).json()) as { failed?: boolean }).failed).toBeUndefined();
    const over = (await (await toolCall(b, "one more")).json()) as { output: string; failed: boolean };
    expect(over.failed).toBe(true);
    expect(over.output).toContain(`more than ${BACKEND_SEARCHES_PER_MINUTE} searches in a minute`);
  });

  it.each([
    ["searx.example.org", "https://searx.example.org"],
    ["http://127.0.0.1:8888/", "http://127.0.0.1:8888"],
    ["https://example.org/searx/search", "https://example.org/searx"],
    ["  https://searx.example.org//  ", "https://searx.example.org"],
    ["ftp://searx.example.org", null],
    ["https://user:pw@searx.example.org", null],
    ["not an address", null],
    ["", null],
  ])("reads the SearXNG address %j as %j", (typed, want) => {
    expect(normalizeSearxngUrl(typed)).toBe(want);
    if (want) expect(decodeSearchBackend(encodeSearchBackend({ kind: "searxng", url: typed }))).toEqual({ kind: "searxng", url: want });
  });

  it("web_search goes to your own SearXNG's JSON search, and says what to change when it refuses", async () => {
    const seen: string[] = [];
    let status = 200;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return status === 200 ? Response.json({ results: [{ title: "Own page", url: "https://a.example/5", content: "from my searx" }] }) : new Response("no", { status });
    });
    const own: SearchBackend = { kind: "searxng", url: "http://93.184.216.34:8080" };
    const ok = (await (await toolCall(own, "rust release")).json()) as { output: string };
    expect(ok.output).toContain("Own page");
    expect(seen).toEqual(["http://93.184.216.34:8080/search?q=rust+release&format=json"]);
    status = 403;
    const off = (await (await toolCall(own, "rust")).json()) as { output: string; failed: boolean };
    expect(off.failed).toBe(true);
    expect(off.output).toContain("Add json to search.formats");
  });

  it("reaches a SearXNG on this computer only when the server runs for one person", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return Response.json({ results: [] });
    });
    const local: SearchBackend = { kind: "searxng", url: "http://127.0.0.1:8888" };
    vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "");
    const refused = (await (await toolCall(local, "rust")).json()) as { output: string; failed: boolean };
    expect(refused.failed).toBe(true);
    expect(refused.output).toContain("only connects to public addresses");
    expect(seen).toEqual([]);
    vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "1");
    const ok = (await (await toolCall(local, "rust")).json()) as { output: string; failed?: boolean };
    expect(ok.failed).toBeUndefined();
    expect(seen).toEqual(["http://127.0.0.1:8888/search?q=rust&format=json"]);
  });

  it.each([
    ["desktop", "on this computer isn't answering"],
    ["app", "isn't answering. Try again"],
    ["all", "docker compose"],
  ])("with our SearXNG down, the %s server says %j and where to choose another", async (where, says) => {
    vi.stubEnv("NEURALGTR_SURFACE", where);
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    const down = (await (await toolCall(null, "rust")).json()) as { output: string; failed: boolean };
    expect(down.failed).toBe(true);
    expect(down.output).toContain(says);
    expect(down.output).toContain("Settings → Tools → Search with");
  });

  it("never shows a configured SearXNG address (its secret path) when it is down", async () => {
    vi.stubEnv("NEURALGTR_SURFACE", "all");
    vi.stubEnv("NEURALGTR_SEARXNG_URL", "https://search.example.com/s3cret-path");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    const down = (await (await toolCall(null, "rust")).json()) as { output: string; failed: boolean };
    expect(down.failed).toBe(true);
    expect(down.output).toContain("isn't answering. Try again");
    expect(down.output).not.toContain("s3cret-path");
  });
});
