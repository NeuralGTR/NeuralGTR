import { afterEach, describe, expect, it, vi } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { loadReleases, releasesOrNone } from "./changelog";

/**
 * The changelog's fetch (docs/product/web.md#changelog): GitHub's answer becomes the release list, and any failure
 * becomes `unavailable` (never an empty list that would read as "no releases yet"). `fetch` is a stubbed global.
 */

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("loadReleases", () => {
  it("asks GitHub's releases API for the site's repository and parses the answer", async () => {
    const fetch = reply(RELEASES_REPLY);
    vi.stubGlobal("fetch", fetch);
    const list = await loadReleases();
    expect(list.status === "ok" && list.releases.map((r) => r.tag)).toEqual(["v0.3.0-beta.1", "v0.2.0", "v0.1.0"]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/yourscemal/NeuralGTR/releases?per_page=100");
    expect(new Headers(init.headers).get("authorization")).toBeNull();
  });

  it("sends the token when one is set (a private repository)", async () => {
    vi.stubEnv("NEURALGTR_GITHUB_TOKEN", "ghp_test");
    const fetch = reply([]);
    vi.stubGlobal("fetch", fetch);
    expect(await loadReleases()).toEqual({ status: "ok", releases: [] });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer ghp_test");
  });

  it("is unavailable when GitHub refuses, answers garbage or can't be reached", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const fetch of [
      reply({ message: "Not Found" }, 404),
      reply({ message: "Not Found" }, 200),
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    ]) {
      vi.stubGlobal("fetch", fetch);
      expect(await loadReleases()).toEqual({ status: "unavailable" });
      expect(await releasesOrNone()).toEqual([]);
    }
  });
});
