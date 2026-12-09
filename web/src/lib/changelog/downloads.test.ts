import { describe, expect, it } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { DOWNLOAD_PACKAGES, downloadTarget, isDownloadPackage } from "./downloads";

/**
 * The website's one-click downloads (lib/changelog/downloads.ts): each package goes to its file of the latest stable
 * release, or to that release's page when the release has no such file. In the fixture that release is v0.2.0.
 */
const RELEASES = parseReleases(RELEASES_REPLY);
const DL = "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.2.0/";
const PAGE = "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0";

describe("downloadTarget", () => {
  it.each([
    // a release with only the universal app: both Mac packages get it
    ["mac", `${DL}NeuralGTR-darwin-universal-0.2.0.zip`],
    ["mac-intel", `${DL}NeuralGTR-darwin-universal-0.2.0.zip`],
    ["windows", `${DL}NeuralGTR-0.2.0-x64-Setup.exe`],
    ["linux-deb", `${DL}neuralgtr_0.2.0_amd64.deb`],
    // not in the release: its page
    ["windows-arm", PAGE],
    ["linux-appimage-arm", PAGE],
  ] as const)("%s", (pkg, url) => expect(downloadTarget(RELEASES, pkg)).toBe(url));

  it("prefers the Mac disk image to the zip", () => {
    const withDmg = RELEASES.map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, { name: "NeuralGTR-0.2.0-universal.dmg", url: `${DL}NeuralGTR-0.2.0-universal.dmg` }] } : r));
    expect(downloadTarget(withDmg, "mac")).toBe(`${DL}NeuralGTR-0.2.0-universal.dmg`);
  });

  it("each Mac processor gets its own disk image once the release has them", () => {
    const own = RELEASES.map((r) =>
      r.tag === "v0.2.0"
        ? { ...r, assets: [...r.assets, ...["arm64", "x64", "universal"].map((a) => ({ name: `NeuralGTR-0.2.0-${a}.dmg`, url: `${DL}NeuralGTR-0.2.0-${a}.dmg` }))] }
        : r,
    );
    expect(downloadTarget(own, "mac")).toBe(`${DL}NeuralGTR-0.2.0-arm64.dmg`);
    expect(downloadTarget(own, "mac-intel")).toBe(`${DL}NeuralGTR-0.2.0-x64.dmg`);
  });

  it("nothing before the first stable release, and only known package names", () => {
    expect(downloadTarget(RELEASES.filter((r) => r.prerelease), "mac")).toBeNull();
    expect(DOWNLOAD_PACKAGES.every(isDownloadPackage)).toBe(true);
    expect(isDownloadPackage("../etc")).toBe(false);
  });
});
