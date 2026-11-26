import { afterEach, describe, expect, it, vi } from "vitest";

import { webSearch } from "@/lib/server/web-search";

/** SearXNG and the pages, stubbed at fetch: each query gets one hit of its own (public IP literals, no DNS). */
function stubWeb() {
  const asked: string[] = [];
  let n = 0;
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname === "/search") {
      const q = url.searchParams.get("q") ?? "";
      asked.push(q);
      n++;
      return Response.json({ results: [{ url: `https://93.184.216.${n}/page`, title: `Hit for ${q}`, content: `About ${q}` }] });
    }
    return new Response(`<html><title>${url.hostname}</title><body><p>Page at ${url.hostname} with figures.</p></body></html>`, {
      headers: { "Content-Type": "text/html" },
    });
  });
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe("steering a web search", () => {
  it("searches a message sent while it searched, and reads its pages too", async () => {
    const asked = stubWeb();
    const steers = [["only results from 2025"], []];
    const result = await webSearch("solar capacity in Spain", ["solar capacity Spain"], new AbortController().signal, () => {}, () => steers.shift() ?? []);
    expect(asked).toContain("only results from 2025");
    expect(result.info.queries).toEqual(["solar capacity Spain", "only results from 2025"]);
    expect(result.info.sources?.map((s) => s.title)).toContain("Hit for only results from 2025");
  });

  it("searches only the planned queries when nothing came", async () => {
    const asked = stubWeb();
    const result = await webSearch("solar capacity in Spain", ["solar capacity Spain"], new AbortController().signal, () => {});
    expect(asked).toEqual(["solar capacity Spain"]);
    expect(result.info.queries).toEqual(["solar capacity Spain"]);
  });
});
