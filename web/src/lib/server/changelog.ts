import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import { parseReleases, sourceRepo, type Release } from "@/lib/changelog/changelog";
import { LAST_ELECTRON_TAG } from "@/lib/changelog/update-feed";

/**
 * What the changelog shows (docs/product/web.md#changelog): the releases, or `unavailable` when GitHub couldn't be
 * reached or refused, which the page says in plain words instead of showing an empty list as if there were none.
 */
export type ReleaseList = { status: "ok"; releases: Release[] } | { status: "unavailable" };

const TIMEOUT_MS = 8_000;

/** Marks the cached list, so GitHub's word of a change (`/api/releases/changed`) has it read again. */
export const RELEASES_TAG = "releases";

const KEPT_MS = 24 * 60 * 60 * 1000;
let lastRead: { list: ReleaseList; at: number } | null = null;

/**
 * The repository's GitHub Releases, cached for five minutes, so a new release (or one taken back) shows soon: about
 * twelve calls an hour per server, inside GitHub's 60 an hour without a token. That limit counts per address, which
 * hosts share, so when GitHub doesn't answer the last list this server read stays, for a day at most.
 * `NEURALGTR_GITHUB_TOKEN` (a read-only token) is only needed while the repository is private.
 */
export async function loadReleases(): Promise<ReleaseList> {
  "use cache";
  cacheTag(RELEASES_TAG);
  const result = await fetchReleases();
  if (result.status === "ok") lastRead = { list: result, at: Date.now() };
  const kept = result.status === "ok" || !lastRead || Date.now() - lastRead.at > KEPT_MS ? result : lastRead.list;
  cacheLife(kept.status === "ok" ? { stale: 60, revalidate: 300, expire: 86_400 } : { stale: 60, revalidate: 300, expire: 600 });
  return kept;
}

/** GitHub's longest page of releases. */
const PAGE = 100;

/**
 * The newest releases, and the last one with the Electron app once it is no longer among them: old copies go on asking for its
 * files (lib/changelog/update-feed.ts, linux-repo.ts). A list without it counts as no answer, or their `apt update` would fail.
 */
async function fetchReleases(): Promise<ReleaseList> {
  const newest = await ask(`releases?per_page=${PAGE}`);
  if (!newest) return { status: "unavailable" };
  try {
    const releases = parseReleases(newest);
    if ((newest as unknown[]).length < PAGE || releases.some((r) => r.tag === LAST_ELECTRON_TAG)) return { status: "ok", releases };
    const last = await ask(`releases/tags/${LAST_ELECTRON_TAG}`);
    return last ? { status: "ok", releases: [...releases, ...parseReleases([last])] } : { status: "unavailable" };
  } catch (err) {
    console.warn(`changelog: GitHub releases weren't understood: ${err instanceof Error ? err.message : String(err)}`);
    return { status: "unavailable" };
  }
}

/** What GitHub says of the repository at `path`; an empty list without a repository, null when it couldn't be asked. */
async function ask(path: string): Promise<unknown> {
  const repo = sourceRepo();
  if (!repo) return [];
  const token = process.env.NEURALGTR_GITHUB_TOKEN?.trim();
  try {
    const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/${path}`, {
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
      return null;
    }
    return await res.json();
  } catch (err) {
    console.warn(`changelog: GitHub releases failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** The releases when they loaded, else none: for the sitemap, the feeds and static params, which have no error to show. */
export async function releasesOrNone(): Promise<Release[]> {
  const list = await loadReleases();
  return list.status === "ok" ? list.releases : [];
}

/**
 * A small text file of a release (the update feed's Windows `RELEASES-<arch>` list), cached like the releases. Only
 * the repository's own release files on github.com are fetched; null when it couldn't be read.
 */
export async function releaseFileText(url: string): Promise<string | null> {
  "use cache";
  const repo = sourceRepo();
  if (!repo || !url.startsWith(`https://github.com/${repo.owner}/${repo.repo}/releases/download/`)) return null;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "NeuralGTR-website" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = res.ok ? await res.text() : null;
    cacheLife(text !== null && text.length <= 64_000 ? { stale: 300, revalidate: 3_600, expire: 86_400 } : { stale: 60, revalidate: 300, expire: 600 });
    return text !== null && text.length <= 64_000 ? text : null;
  } catch {
    cacheLife({ stale: 60, revalidate: 300, expire: 600 });
    return null;
  }
}
