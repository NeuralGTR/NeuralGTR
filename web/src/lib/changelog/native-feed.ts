/**
 * The native desktop app's update feed (docs/product/desktop-core.md#the-served-feed): `/updates/native/latest.json`, apart from the
 * Electron app's (update-feed.ts). A release that has the native app carries its answer as a file, signed when the release was
 * made (app/packaging/release.mjs). The website hands out what is signed as it is and holds no key: the app believes only the
 * signature. Beside it goes when the release was published, which nobody knew when it was signed. What is checked here keeps a release that was put together wrongly from reaching anyone.
 */

import type { Release } from "./changelog";

/** The signed answer's name among a release's files (app/packaging/draft.mjs). */
export const NATIVE_FEED_FILE = "NeuralGTR-Native-latest.json";

const VERSION = /^v(\d+\.\d+\.\d+)$/;

/** The newest stable release with the native app in it, and where its answer is. Null while there is none; a release without the native app is passed over. */
export function nativeRelease(releases: Release[]): { release: Release; url: string } | null {
  for (const release of releases) {
    if (release.prerelease || !VERSION.test(release.tag)) continue;
    const url = release.assets.find((a) => a.name === NATIVE_FEED_FILE)?.url;
    if (url) return { release, url };
  }
  return null;
}

/** What the app is answered, or null when the file isn't the release's own: for this app, of the tag's version, and naming only files the release has. */
export function nativeAnswer(text: string, release: Release): { signed: string; signatures: unknown[]; publishedAt: number } | null {
  try {
    const { signed, signatures } = JSON.parse(text) as { signed: string; signatures: unknown };
    if (!Array.isArray(signatures) || !signatures.length) return null;
    const said = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(signed), (c) => c.charCodeAt(0)))) as { product: unknown; version: unknown; files: Record<string, { url: string }> };
    const has = new Set(release.assets.map((a) => a.url));
    const files = Object.values(said.files);
    const own = said.product === "neuralgtr-native" && said.version === VERSION.exec(release.tag)?.[1] && files.length > 0 && files.every((f) => has.has(f.url));
    return own ? { signed, signatures, publishedAt: release.published } : null;
  } catch {
    return null;
  }
}
