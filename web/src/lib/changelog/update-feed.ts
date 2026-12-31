/**
 * The update feed of the Electron app, which 0.7.0 was the last release of (docs/product/desktop.md#updates), read from the
 * GitHub Releases for the copies that still ask: the website
 * answers `/updates/desktop/<platform>-<arch>/<file>` and the release's files are the packages. A build finds the feed
 * at the address fixed when it was made (`NEURALGTR_UPDATE_FEED`):
 *
 * - macOS: `darwin-<arch>/RELEASES.json`, Squirrel.Mac's JSON format, pointing at the release's zip for that processor
 *   (`NeuralGTR-darwin-<arch>-<version>.zip`), else its universal zip (older releases). A universal app asks with
 *   the processor it runs on, so its next update moves it to that processor's app.
 * - Windows: `win32-<arch>/RELEASES` (Squirrel.Windows' list, the release's `RELEASES-<arch>` file as is), then the
 *   package it names, `NeuralGTR-<version>-full.nupkg` or `-delta.nupkg` (only the changes since the release before),
 *   redirected to the release's `NeuralGTR-<version>-<arch>-full.nupkg` / `-delta.nupkg`.
 * - Every system: `<platform>-<arch>/latest.json`, the newest version, its name, its release page and the day it was
 *   published, and how many days the staged rollout lasts (`rolloutDays`, set in the admin console, lib/desktop/rollout.ts;
 *   left out when the server has no settings, so a copy waits its default week); on Linux also the AppImage for that
 *   processor and the release's SHA256SUMS.txt, which an AppImage downloads to replace itself.
 * - Every system: `<platform>-<arch>/notes.json?v=<running>`, the notes of the newest stable releases up to the running
 *   version, newest first, for the dialog after an update, which today's app asks for here too (lib/desktop/whats-new.ts). The app picks the ones since the
 *   version it ran before on its own, so that version never leaves the computer.
 *
 * Only the latest stable release that has the Electron app is ever offered (`electronRelease`). `latest.json` also names today's
 * app (`native`: its version and release page), so that the last Electron version can say that it is there. That app has a feed of
 * its own (native-feed.ts). Every address handed out is a file of that release on github.com.
 */

import { feedRolloutDays } from "@/lib/desktop/rollout";
import { WHATS_NEW_MAX_NOTES, WHATS_NEW_MAX_RELEASES, type WhatsNew } from "@/lib/desktop/whats-new";
import { newer } from "@/lib/semver";

import { plainText, type Release } from "./changelog";
import { APP_FEED, appRelease, FEED_BEFORE } from "./native-feed";

export type FeedAnswer =
  | { kind: "json"; body: unknown }
  /** Serve this release file's text as is. */
  | { kind: "file"; url: string }
  | { kind: "redirect"; url: string }
  | { kind: "not-found" };

const TARGET = /^(darwin|win32|linux)-(x64|arm64)$/;
const VERSION = /^v?(\d+\.\d+\.\d+)$/;

/** The files a copy of the Electron app updates from. */
const ELECTRON = /^(?:RELEASES-(?:x64|arm64)|NeuralGTR-darwin-(?:x64|arm64|universal)-[\d.]+\.zip|NeuralGTR-[\d.]+-(?:x64|arm64)\.AppImage)$/;

/** The last release with it (docs/product/desktop.md#updates). */
export const LAST_ELECTRON_TAG = "v0.7.0";

/** The newest stable release with the Electron app in it. */
export const electronRelease = (releases: Release[]) => releases.find((r) => !r.prerelease && r.assets.some((a) => ELECTRON.test(a.name)));

/**
 * What the feed answers for one request. `current` is the version the app says it runs (macOS sends it, and every
 * system for `notes.json`); `rollout`, the admin console's rollout settings, when the server has them.
 */
export function feedAnswer(
  releases: Release[],
  target: string,
  file: string,
  current?: string | null,
  rollout?: { days: number; releasedToAll: string | null },
): FeedAnswer {
  const m = TARGET.exec(target);
  if (!m) return { kind: "not-found" };
  const [, platform, arch] = m;
  const release = electronRelease(releases);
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
  const kind = platform === "win32" && version ? (["full", "delta"] as const).find((k) => file === `NeuralGTR-${version}-${k}.nupkg`) : undefined;
  if (kind) {
    const pkg = asset(`NeuralGTR-${version}-${arch}-${kind}.nupkg`);
    return pkg ? { kind: "redirect", url: pkg } : { kind: "not-found" };
  }

  if (file === "notes.json") {
    const running = current && VERSION.exec(current)?.[1];
    if (!running) return { kind: "not-found" };
    const picked = releases
      .filter((r) => !r.prerelease)
      .map((r) => ({ r, v: VERSION.exec(r.tag)?.[1] }))
      .filter((x): x is { r: Release; v: string } => !!x.v && !newer(x.v, running))
      .sort((a, b) => (newer(a.v, b.v) ? -1 : newer(b.v, a.v) ? 1 : 0))
      .slice(0, WHATS_NEW_MAX_RELEASES);
    const body: WhatsNew = {
      version: running,
      releases: picked.map(({ r, v }) => ({ version: v, name: r.title, date: r.date, url: r.url, notes: r.notes.slice(0, WHATS_NEW_MAX_NOTES) })),
    };
    return { kind: "json", body };
  }

  if (file === "latest.json") {
    if (!release || !version) return { kind: "not-found" };
    const appimage = platform === "linux" ? asset(`NeuralGTR-${version}-${arch}.AppImage`) : undefined;
    const sums = asset("SHA256SUMS.txt");
    const days = rollout ? { rolloutDays: feedRolloutDays(rollout.days, rollout.releasedToAll, version) } : {};
    const next = appRelease(releases, APP_FEED, FEED_BEFORE)?.release;
    const native = next ? { native: { version: next.tag.slice(1), url: next.url } } : {};
    return { kind: "json", body: { version, name: release.title, url: release.url, date: release.date, ...days, ...native, ...(appimage && sums ? { appimage, sums } : {}) } };
  }
  return { kind: "not-found" };
}
