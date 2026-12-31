/**
 * The website's download links (docs/product/web.md#website): `/download/<package>` sends the browser straight to that
 * file of the latest stable GitHub Release, so a download starts with one click instead of a page of files. The names
 * are the native app's (app/packaging), and the Electron app's for a release without it (0.6.1 and before).
 * A package the release doesn't have falls back to the release's page.
 */

import type { ReleaseDownloads } from "@/lib/analytics/installs";

import { latestRelease, type Release, type ReleaseAsset } from "./changelog";
import { electronRelease } from "./update-feed";

export const DOWNLOAD_PACKAGES = [
  // Apple silicon; `mac-intel` the Intel build. Older releases had one universal app, which both fall back to.
  "mac",
  "mac-intel",
  "windows",
  "windows-arm",
  "linux-deb",
  "linux-deb-arm",
  "linux-rpm",
  "linux-rpm-arm",
  "linux-appimage",
  "linux-appimage-arm",
] as const;
export type DownloadPackage = (typeof DOWNLOAD_PACKAGES)[number];

export const isDownloadPackage = (v: string): v is DownloadPackage => (DOWNLOAD_PACKAGES as readonly string[]).includes(v);

/** A Mac package's names in release `v`: the processor's disk image and zip, then the universal app's. */
const macNames = (arch: "arm64" | "x64", v: string) => [`NeuralGTR-${v}-${arch}.dmg`, `NeuralGTR-darwin-${arch}-${v}.zip`, `NeuralGTR-${v}-universal.dmg`, `NeuralGTR-darwin-universal-${v}.zip`];

/** The file names a package may have in release `v`, best first: the native app's, then the Electron app's (the Mac's disk image before its zip). */
function namesFor(p: DownloadPackage, v: string): string[] {
  switch (p) {
    case "mac":
      return [`NeuralGTR-${v}-macos-aarch64.dmg`, ...macNames("arm64", v)];
    case "mac-intel":
      return [`NeuralGTR-${v}-macos-x86_64.dmg`, ...macNames("x64", v)];
    case "windows":
      return [`NeuralGTR-${v}-windows-x86_64.exe`, `NeuralGTR-${v}-x64-Setup.exe`];
    case "windows-arm":
      return [`NeuralGTR-${v}-windows-aarch64.exe`, `NeuralGTR-${v}-arm64-Setup.exe`];
    case "linux-deb":
      return [`NeuralGTR-${v}-linux-x86_64.deb`, `neuralgtr_${v}_amd64.deb`];
    case "linux-deb-arm":
      return [`NeuralGTR-${v}-linux-aarch64.deb`, `neuralgtr_${v}_arm64.deb`];
    case "linux-rpm":
      return [`NeuralGTR-${v}-linux-x86_64.rpm`, `neuralgtr-${v}-1.x86_64.rpm`];
    case "linux-rpm-arm":
      return [`NeuralGTR-${v}-linux-aarch64.rpm`, `neuralgtr-${v}-1.arm64.rpm`];
    case "linux-appimage":
      return [`NeuralGTR-${v}-linux-x86_64.AppImage`, `NeuralGTR-${v}-x64.AppImage`];
    case "linux-appimage-arm":
      return [`NeuralGTR-${v}-linux-aarch64.AppImage`, `NeuralGTR-${v}-arm64.AppImage`];
  }
}

/** The latest release's file for a package; undefined when it has none. */
export function downloadFile(releases: Release[], p: DownloadPackage): ReleaseAsset | undefined {
  const release = latestRelease(releases);
  const names = release ? namesFor(p, release.tag.replace(/^v/, "")) : [];
  return names.map((name) => release?.assets.find((a) => a.name === name)).find(Boolean);
}

/** Where `/download/<package>` sends the browser: the file, else the latest release's page, else null (no release yet). */
export const downloadTarget = (releases: Release[], p: DownloadPackage): string | null => downloadFile(releases, p)?.url ?? latestRelease(releases)?.url ?? null;

/**
 * `/download/earlier` (EARLIER, lib/site.ts): the release page of 0.7.0, the last one with the Electron app, whose data only that release's apps can still bring over
 * (docs/product/desktop.md#the-electron-app). Null while there is no release of it.
 */
export const earlierDownload = (releases: Release[]): string | null => electronRelease(releases)?.url ?? null;

/**
 * Which system a release file installs the app on, or null for the files that aren't an install: the update feed's
 * packages and lists, checksums, `ngtr`, and the Mac zip that updates download.
 */
export function installerSystem(name: string): "mac" | "windows" | "linux" | null {
  // Only leads apt from the package's earlier name to today's (desktop/scripts/linux-repo.mjs).
  if (name.startsWith("neuralgtr-native_")) return null;
  if (/\.dmg$/.test(name)) return "mac";
  if (/-Setup\.exe$/.test(name) || /^NeuralGTR-win32-.*\.zip$/.test(name) || /^NeuralGTR-\d.*-windows-.*\.exe$/.test(name)) return "windows";
  if (/\.(?:deb|rpm|AppImage|flatpak|snap)$/.test(name) || /^NeuralGTR-linux-.*\.zip$/.test(name) || /^NeuralGTR-\d.*-linux-.*\.tar\.xz$/.test(name)) return "linux";
  return null;
}

/** How often each release's installers were downloaded from GitHub, by system, newest release first. */
export function installerDownloads(releases: Release[]): ReleaseDownloads[] {
  return releases.map((r) => {
    const n = { mac: 0, windows: 0, linux: 0 };
    for (const a of r.assets) {
      const system = installerSystem(a.name);
      if (system) n[system] += a.downloads ?? 0;
    }
    return { version: r.tag.replace(/^v/, ""), date: r.date, ...n };
  });
}
