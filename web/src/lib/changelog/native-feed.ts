/**
 * The desktop app's update feed (docs/product/desktop-core.md#the-served-feed): `/updates/app/latest.json`, apart from the
 * Electron app's (update-feed.ts). A release carries its answer as a file, signed when the release was
 * made (app/packaging/release.mjs). The website hands out what is signed as it is and holds no key: the app believes only the
 * signature. Beside it goes when the release was published, which nobody knew when it was signed. What is checked here keeps a release that was put together wrongly from reaching anyone.
 */

import type { Release } from "./changelog";

/**
 * The signed answer's name among a release's files, and what it calls the app (app/packaging/draft.mjs). Every release has both:
 * 0.7.0 asks at `/updates/native/latest.json` and knows only its own words, so that address answers for good.
 */
export const APP_FEED = { file: "NeuralGTR-latest.json", product: "neuralgtr" };
export const FEED_BEFORE = { file: "NeuralGTR-Native-latest.json", product: "neuralgtr-native" };
export type AppFeed = typeof APP_FEED;

const VERSION = /^v(\d+\.\d+\.\d+)$/;

/** The newest stable release with one of these answers, and where that is. Null while there is none; a release without is passed over. */
export function appRelease(releases: Release[], ...feeds: AppFeed[]): { release: Release; url: string } | null {
  for (const release of releases) {
    if (release.prerelease || !VERSION.test(release.tag)) continue;
    const url = release.assets.find((a) => feeds.some((f) => f.file === a.name))?.url;
    if (url) return { release, url };
  }
  return null;
}

/** What the app is answered, or null when the file isn't the release's own: for this app, of the tag's version, and naming only files the release has. */
export function appAnswer(text: string, release: Release, { product }: AppFeed): { signed: string; signatures: unknown[]; publishedAt: number } | null {
  try {
    const { signed, signatures } = JSON.parse(text) as { signed: string; signatures: unknown };
    if (!Array.isArray(signatures) || !signatures.length) return null;
    const said = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(signed), (c) => c.charCodeAt(0)))) as { product: unknown; version: unknown; files: Record<string, { url: string }> };
    const has = new Set(release.assets.map((a) => a.url));
    const files = Object.values(said.files);
    const own = said.product === product && said.version === VERSION.exec(release.tag)?.[1] && files.length > 0 && files.every((f) => has.has(f.url));
    return own ? { signed, signatures, publishedAt: release.published } : null;
  } catch {
    return null;
  }
}
