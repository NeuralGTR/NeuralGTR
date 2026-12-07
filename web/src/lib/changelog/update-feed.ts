/**
 * The desktop app's update feed (docs/product/desktop.md#updates), read from the latest GitHub Release: the website
 * answers `/updates/desktop/<platform>-<arch>/<file>` and the release's files are the packages. A build finds the feed
 * at the address fixed when it was made (`NEURALGTR_UPDATE_FEED`, `updateFeedUrl` in desktop/src/policy.ts):
 *
 * - macOS: `darwin-<arch>/RELEASES.json`, Squirrel.Mac's JSON format, pointing at the release's universal zip.
 * - Windows: `win32-<arch>/RELEASES` (Squirrel.Windows' list, the release's `RELEASES-<arch>` file as is), then the
 *   package it names, `NeuralGTR-<version>-full.nupkg`, redirected to the release's `NeuralGTR-<version>-<arch>-full.nupkg`.
 * - Linux (deb, rpm, AppImage have no updater): `linux-<arch>/latest.json`, the version and the release's page, for the
 *   app to say a new version is out.
 *
 * Only the latest stable release is ever offered. Every address handed out is a file of that release on github.com.
 */

import { latestRelease, plainText, type Release } from "./changelog";

export type FeedAnswer =
  | { kind: "json"; body: unknown }
  /** Serve this release file's text as is. */
  | { kind: "file"; url: string }
  | { kind: "redirect"; url: string }
  | { kind: "not-found" };

const TARGET = /^(darwin|win32|linux)-(x64|arm64)$/;
const VERSION = /^v?(\d+\.\d+\.\d+)$/;

/** What the feed answers for one request. `current` is the version the app says it runs (macOS sends it). */
export function feedAnswer(releases: Release[], target: string, file: string, current?: string | null): FeedAnswer {
  const m = TARGET.exec(target);
  if (!m) return { kind: "not-found" };
  const [, platform, arch] = m;
  const release = latestRelease(releases);
  const version = release && VERSION.exec(release.tag)?.[1];
  const asset = (name: string) => release?.assets.find((a) => a.name === name)?.url;

  if (platform === "darwin" && file === "RELEASES.json") {
    const zip = version && (asset(`NeuralGTR-darwin-${arch}-${version}.zip`) ?? asset(`NeuralGTR-darwin-universal-${version}.zip`));
    // Squirrel.Mac installs whatever `currentRelease` names when it isn't the running version, so with nothing to
    // offer the feed names the running version and an empty list.
    if (!release || !version || !zip) {
      const running = current && VERSION.exec(current)?.[1];
      return running ? { kind: "json", body: { currentRelease: running, releases: [] } } : { kind: "not-found" };
    }
    const updateTo = { version, pub_date: `${release.date}T00:00:00Z`, notes: plainText(release.notes).slice(0, 2_000), name: release.title, url: zip };
    return { kind: "json", body: { currentRelease: version, releases: [{ version, updateTo }] } };
  }

  if (platform === "win32" && file === "RELEASES") {
    const list = asset(`RELEASES-${arch}`);
    return list ? { kind: "file", url: list } : { kind: "not-found" };
  }
  if (platform === "win32" && version && file === `NeuralGTR-${version}-full.nupkg`) {
    const pkg = asset(`NeuralGTR-${version}-${arch}-full.nupkg`);
    return pkg ? { kind: "redirect", url: pkg } : { kind: "not-found" };
  }

  if (platform === "linux" && file === "latest.json") {
    return release && version ? { kind: "json", body: { version, name: release.title, url: release.url } } : { kind: "not-found" };
  }
  return { kind: "not-found" };
}
