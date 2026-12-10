import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/hosted/v1/search/route";
import { POST as TOOLS } from "@/app/api/tools/route";
import { resetDatabaseForTests } from "@/lib/server/accounts/db";
import { resetRateLimitsForTests, SEARCHES_PER_DAY, SEARCHES_PER_MINUTE } from "@/lib/server/accounts/http";

const search = (body: unknown, ip = "203.0.113.9") =>
  POST(
    new Request("http://localhost/api/hosted/v1/search", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );

/** The search server, stubbed at fetch: what it was asked. */
function searxng(answer: () => Response = () => Response.json({ results: [{ url: "https://a.example/1", title: "A page", content: "About it", engine: "x", publishedDate: "2026-12-01" }] })) {
  const asked: URL[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    asked.push(new URL(String(input)));
    return answer();
  });
  return asked;
}

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("a desktop app's web search through the service (docs/product/search.md#in-the-desktop-app)", () => {
  it("searches for a guest and gives back only what the search layer reads", async () => {
    const asked = searxng();
    const res = await search({ query: " rust release ", extra: { categories: "news", time_range: "week" } });
    expect(await res.json()).toEqual({ hits: [{ url: "https://a.example/1", title: "A page", content: "About it", publishedDate: "2026-12-01" }] });
    expect(Object.fromEntries(asked[0].searchParams)).toMatchObject({ q: "rust release", categories: "news", time_range: "week" });
  });

  it("passes on no parameter of its own choosing, and cuts a long query", async () => {
    const asked = searxng();
    await search({ query: "x".repeat(5000), extra: { engines: "evil", time_range: "week&engines=evil", categories: "files", q: "other" } });
    expect(asked[0].searchParams.get("q")).toHaveLength(500);
    expect(asked[0].searchParams.get("engines")).toBeNull();
    expect(asked[0].searchParams.get("time_range")).toBeNull();
    expect(asked[0].searchParams.get("categories")).not.toBe("files");
  });

  it.each([[{}], [{ query: "  " }], [{ query: 5 }], [null]])("refuses %j without searching", async (body) => {
    const asked = searxng();
    expect((await search(body)).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it("never repeats the search server's words or address", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    searxng(() => {
      throw new Error("connect failed https://search.example/secret-path");
    });
    const res = await search({ query: "x" });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("secret-path");
  });

  it("stops a network past its minute, and past its day, but not another one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T00:00:00Z") });
    searxng();
    for (let i = 0; i < SEARCHES_PER_MINUTE; i++) expect((await search({ query: "x" })).status).toBe(200);
    expect((await search({ query: "x" })).status).toBe(429);
    expect((await search({ query: "x" }, "198.51.100.7")).status).toBe(200);
    for (let i = SEARCHES_PER_MINUTE; i < SEARCHES_PER_DAY; i++) {
      if (i % SEARCHES_PER_MINUTE === 0) vi.setSystemTime(Date.now() + 61_000);
      expect((await search({ query: "x" })).status).toBe(200);
    }
    vi.setSystemTime(Date.now() + 61_000);
    const res = await search({ query: "x" });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toMatch(/today's web searches/);
  });
});

describe("where the desktop app's searches go", () => {
  const RELAY = "http://127.0.0.1:40000";
  /** The `web_search` tool as the app's page calls it, with who answered. */
  async function run(answers: { healthz?: string; relay?: () => Response }, env: Record<string, string> = {}) {
    vi.resetModules();
    for (const [k, v] of Object.entries({ NEURALGTR_SURFACE: "desktop", NEURALGTR_ACCOUNT_RELAY: RELAY, NEURALGTR_ACCOUNT_RELAY_SECRET: "s".repeat(43), ...env })) vi.stubEnv(k, v);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/healthz") return answers.healthz === undefined ? Promise.reject(new Error("refused")) : new Response(answers.healthz);
      // Each request also asks the account for its search engine: none here.
      if (url.pathname === "/api/providers") return new Response(null, { status: 404 });
      asked.push(url.origin + url.pathname);
      if (url.origin === RELAY) return answers.relay?.() ?? Response.json({ hits: [{ url: "https://a.example/1", title: "From the service" }] });
      return Response.json({ results: [{ url: "https://a.example/2", title: "From SearXNG" }] });
    });
    const { POST: tools } = (await import("@/app/api/tools/route")) as { POST: typeof TOOLS };
    const res = await tools(
      new Request("http://localhost/api/tools", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool: "web_search", args: { query: "rust" } }) }),
    );
    return { asked, text: await res.text() };
  }

  it.each([
    ["the service, with nothing set up", {}, {}, `${RELAY}/hosted/v1/search`, "From the service"],
    ["the service, when something else is on that port", { healthz: "<html>" }, {}, `${RELAY}/hosted/v1/search`, "From the service"],
    ["a SearXNG on this computer", { healthz: "OK" }, {}, "http://127.0.0.1:8888/search", "From SearXNG"],
    ["the SearXNG it was given", {}, { NEURALGTR_SEARXNG_URL: "http://10.0.0.5:8888" }, "http://10.0.0.5:8888/search", "From SearXNG"],
  ])("%s", async (_name, answers, env, at, title) => {
    const { asked, text } = await run(answers, env);
    expect(asked).toEqual([at]);
    expect(text).toContain(title);
  });

  it("shows the service's own words when it refuses", async () => {
    const { text } = await run({ relay: () => Response.json({ error: "Too many web searches in a minute." }, { status: 429 }) });
    expect(text).toContain("Too many web searches in a minute.");
  });
});
