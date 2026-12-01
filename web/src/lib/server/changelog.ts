import "server-only";

import { cacheLife } from "next/cache";

import { parseReleases, sourceRepo, type Release } from "@/lib/changelog/changelog";

/**
 * What the changelog shows (docs/product/web.md#changelog): the releases, or `unavailable` when GitHub couldn't be
 * reached or refused, which the page says in plain words instead of showing an empty list as if there were none.
 */
export type ReleaseList = { status: "ok"; releases: Release[] } | { status: "unavailable" };

const TIMEOUT_MS = 8_000;

/**
 * The repository's GitHub Releases, cached: an answer is kept for an hour (about one call an hour per server, well
 * inside GitHub's 60 an hour without a token), a failure for five minutes so a short outage heals itself.
 * `NEURALGTR_GITHUB_TOKEN` (a read-only token) is only needed while the repository is private.
 */
export async function loadReleases(): Promise<ReleaseList> {
  "use cache";
  const result = await fetchReleases();
  cacheLife(result.status === "ok" ? { stale: 300, revalidate: 3_600, expire: 86_400 } : { stale: 60, revalidate: 300, expire: 600 });
  return result;
}

async function fetchReleases(): Promise<ReleaseList> {
  const repo = sourceRepo();
  if (!repo) return { status: "ok", releases: [] };
  const token = process.env.NEURALGTR_GITHUB_TOKEN?.trim();
  try {
    const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases?per_page=100`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "NeuralGTR-website",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`changelog: GitHub releases answered ${res.status}`);
      return { status: "unavailable" };
    }
    return { status: "ok", releases: parseReleases(await res.json()) };
  } catch (err) {
    console.warn(`changelog: GitHub releases failed: ${err instanceof Error ? err.message : String(err)}`);
    return { status: "unavailable" };
  }
}

/** The releases when they loaded, else none: for the sitemap, the feeds and static params, which have no error to show. */
export async function releasesOrNone(): Promise<Release[]> {
  const list = await loadReleases();
  return list.status === "ok" ? list.releases : [];
}
