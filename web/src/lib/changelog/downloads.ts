/**
 * The website's download links (docs/product/web.md#website): `/download/<package>` sends the browser straight to that
 * file of the latest stable GitHub Release, so a download starts with one click instead of a page of files. The names
 * are those app/packaging gives. A package the release doesn't have falls back to the release's page.
 */

import type { ReleaseDownloads } from "@/lib/analytics/installs";

import { latestRelease, type Release, type ReleaseAsset } from "./changelog";

export const DOWNLOAD_PACKAGES = [
  // Apple silicon; `mac-intel` the Intel build.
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

/** What a package's file is called after `NeuralGTR-<version>-`. */
const FILES: Record<DownloadPackage, string> = {
  mac: "macos-aarch64.dmg",
  "mac-intel": "macos-x86_64.dmg",
  windows: "windows-x86_64.exe",
  "windows-arm": "windows-aarch64.exe",
  "linux-deb": "linux-x86_64.deb",
  "linux-deb-arm": "linux-aarch64.deb",
  "linux-rpm": "linux-x86_64.rpm",
  "linux-rpm-arm": "linux-aarch64.rpm",
  "linux-appimage": "linux-x86_64.AppImage",
  "linux-appimage-arm": "linux-aarch64.AppImage",
};

/** The latest release's file for a package; undefined when it has none. */
export function downloadFile(releases: Release[], p: DownloadPackage): ReleaseAsset | undefined {
  const release = latestRelease(releases);
  return release?.assets.find((a) => a.name === `NeuralGTR-${release.tag.replace(/^v/, "")}-${FILES[p]}`);
}

/** Where `/download/<package>` sends the browser: the file, else the latest release's page, else null (no release yet). */
export const downloadTarget = (releases: Release[], p: DownloadPackage): string | null => downloadFile(releases, p)?.url ?? latestRelease(releases)?.url ?? null;

/**
 * Which system a release file installs the app on, or null for the files that aren't an install: the update feed's
 * packages and lists, checksums, `ngtr`, and the Mac zip that updates download. Releases up to 0.7.0 had other names, which the totals count too.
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
