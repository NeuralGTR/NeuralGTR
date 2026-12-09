/**
 * The website's download links (docs/product/web.md#website): `/download/<package>` sends the browser straight to that
 * file of the latest stable GitHub Release, so a download starts with one click instead of a page of files. The names
 * are the release's own (desktop/scripts/release-assets.mjs). A package the release doesn't have falls back to the
 * release's page.
 */

import { latestRelease, type Release } from "./changelog";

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

/** The file names a package may have in release `v`, best first (the Mac's disk image before its zip). */
function namesFor(p: DownloadPackage, v: string): string[] {
  switch (p) {
    case "mac":
      return macNames("arm64", v);
    case "mac-intel":
      return macNames("x64", v);
    case "windows":
      return [`NeuralGTR-${v}-x64-Setup.exe`];
    case "windows-arm":
      return [`NeuralGTR-${v}-arm64-Setup.exe`];
    case "linux-deb":
      return [`neuralgtr_${v}_amd64.deb`];
    case "linux-deb-arm":
      return [`neuralgtr_${v}_arm64.deb`];
    case "linux-rpm":
      return [`neuralgtr-${v}-1.x86_64.rpm`];
    case "linux-rpm-arm":
      return [`neuralgtr-${v}-1.arm64.rpm`];
    case "linux-appimage":
      return [`NeuralGTR-${v}-x64.AppImage`];
    case "linux-appimage-arm":
      return [`NeuralGTR-${v}-arm64.AppImage`];
  }
}

/** Where `/download/<package>` sends the browser: the file, else the latest release's page, else null (no release yet). */
export function downloadTarget(releases: Release[], p: DownloadPackage): string | null {
  const release = latestRelease(releases);
  if (!release) return null;
  const v = release.tag.replace(/^v/, "");
  for (const name of namesFor(p, v)) {
    const hit = release.assets.find((a) => a.name === name);
    if (hit) return hit.url;
  }
  return release.url;
}
