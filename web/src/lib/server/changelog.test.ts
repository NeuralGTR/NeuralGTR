import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

let loadReleases: typeof import("./changelog").loadReleases;
let releasesOrNone: typeof import("./changelog").releasesOrNone;

/** A server that has just started: it remembers no list yet. */
beforeEach(async () => {
  vi.resetModules();
  ({ loadReleases, releasesOrNone } = await import("./changelog"));
});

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
    expect(url).toBe("https://api.github.com/repos/NeuralGTR/NeuralGTR/releases?per_page=100");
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

  describe("once a hundred releases came after the last one with the Electron app", () => {
    const [stable] = RELEASES_REPLY.filter((r) => r.tag_name === "v0.2.0");
    const newest = Array.from({ length: 100 }, (_, i) => ({ ...stable, id: 1000 + i, tag_name: `v1.${i}.0` }));
    const github = (byTag: () => Response) => vi.fn(async (url: string) => (url.includes("/tags/") ? byTag() : Response.json(newest)));

    it("asks for that one by its tag, as old copies still need its files", async () => {
      const fetch = github(() => Response.json({ ...stable, tag_name: "v0.7.0" }));
      vi.stubGlobal("fetch", fetch);
      const releases = await releasesOrNone();
      expect(releases).toHaveLength(101);
      expect(releases.at(-1)!.tag).toBe("v0.7.0");
      expect(fetch.mock.calls.map(([url]) => url)[1]).toBe("https://api.github.com/repos/NeuralGTR/NeuralGTR/releases/tags/v0.7.0");
    });

    it("has no list without it, rather than one that tells old copies there is nothing", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.stubGlobal("fetch", github(() => Response.json({ message: "API rate limit exceeded" }, { status: 403 })));
      expect(await loadReleases()).toEqual({ status: "unavailable" });
    });
  });

  it("keeps the last list for a day when GitHub stops answering, and takes a newer one at once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", reply(RELEASES_REPLY));
      const read = await loadReleases();
      vi.stubGlobal("fetch", reply({ message: "API rate limit exceeded" }, 403));
      vi.advanceTimersByTime(23 * 60 * 60 * 1000);
      expect(await loadReleases()).toEqual(read);
      vi.advanceTimersByTime(2 * 60 * 60 * 1000);
      expect(await loadReleases()).toEqual({ status: "unavailable" });
      vi.stubGlobal("fetch", reply([]));
      expect(await loadReleases()).toEqual({ status: "ok", releases: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});
