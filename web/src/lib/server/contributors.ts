import "server-only";

import { cacheLife } from "next/cache";

import { sourceRepo } from "@/lib/changelog/changelog";
import { type Contributor, parseContributors } from "@/lib/contributors";

/**
 * What /contributors shows (docs/product/web.md#contributors): the people, or `unavailable` when GitHub couldn't be
 * reached or refused, which the page says in plain words instead of showing an empty list as if there were nobody.
 */
export type ContributorList = { status: "ok"; contributors: Contributor[] } | { status: "unavailable" };

const TIMEOUT_MS = 8_000;

/**
 * The repository's contributors, cached like the changelog's releases (lib/server/changelog.ts): an answer for an hour,
 * a failure for five minutes. GitHub lists up to 100 a page; the page shows the first 100, most commits first.
 */
export async function loadContributors(): Promise<ContributorList> {
  "use cache";
  const result = await fetchContributors();
  cacheLife(result.status === "ok" ? { stale: 300, revalidate: 3_600, expire: 86_400 } : { stale: 60, revalidate: 300, expire: 600 });
  return result;
}

async function fetchContributors(): Promise<ContributorList> {
  const repo = sourceRepo();
  if (!repo) return { status: "ok", contributors: [] };
  const token = process.env.NEURALGTR_GITHUB_TOKEN?.trim();
  try {
    const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/contributors?per_page=100`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "NeuralGTR-website",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`contributors: GitHub answered ${res.status}`);
      return { status: "unavailable" };
    }
    return { status: "ok", contributors: parseContributors(await res.json()) };
  } catch (err) {
    console.warn(`contributors: GitHub failed: ${err instanceof Error ? err.message : String(err)}`);
    return { status: "unavailable" };
  }
}
