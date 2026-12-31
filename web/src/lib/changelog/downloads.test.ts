import { describe, expect, it } from "vitest";

import { allDownloads } from "@/lib/analytics/installs";
import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { DOWNLOAD_PACKAGES, downloadFile, downloadTarget, earlierDownload, installerDownloads, isDownloadPackage } from "./downloads";

/**
 * The website's one-click downloads (lib/changelog/downloads.ts): each package goes to its file of the latest stable
 * release, or to that release's page when the release has no such file. In the fixture that release is v0.2.0.
 */
const RELEASES = parseReleases(RELEASES_REPLY);
const DL = "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.2.0/";
const PAGE = "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0";

describe("earlierDownload", () => {
  const release = (tag: string, name: string, prerelease = false) => ({ ...RELEASES[0], tag, prerelease, url: `https://github.com/NeuralGTR/NeuralGTR/releases/tag/${tag}`, assets: [{ name, url: `${DL}${name}` }] });
  const native = release("v0.9.0", "NeuralGTR-0.9.0-macos-aarch64.zip");

  it("goes on naming the last release with that app, past later ones without it", () => {
    const all = [native, release("v0.8.1-beta.1", "NeuralGTR-darwin-arm64-0.8.1.zip", true), release("v0.8.0", "NeuralGTR-darwin-arm64-0.8.0.zip"), release("v0.7.0", "NeuralGTR-darwin-arm64-0.7.0.zip")];
    expect(earlierDownload(all)).toBe("https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.8.0");
  });

  it("names none when there is none", () => expect(earlierDownload([native])).toBeNull());
});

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

  it("prefers the native app where a release has both, on every system", () => {
    const files = { mac: "macos-aarch64.dmg", "mac-intel": "macos-x86_64.dmg", windows: "windows-x86_64.exe", "windows-arm": "windows-aarch64.exe", "linux-deb": "linux-x86_64.deb", "linux-deb-arm": "linux-aarch64.deb", "linux-rpm": "linux-x86_64.rpm", "linux-rpm-arm": "linux-aarch64.rpm", "linux-appimage": "linux-x86_64.AppImage", "linux-appimage-arm": "linux-aarch64.AppImage" };
    const both = RELEASES.map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, ...Object.values(files).map((f) => ({ name: `NeuralGTR-0.2.0-${f}`, url: `${DL}NeuralGTR-0.2.0-${f}` }))] } : r));
    for (const p of DOWNLOAD_PACKAGES) expect(downloadTarget(both, p), p).toBe(`${DL}NeuralGTR-0.2.0-${files[p]}`);
  });

  it("knows a file's SHA-256 from GitHub, and nothing that isn't one", () => {
    const name = "NeuralGTR-0.2.0-windows-x86_64.exe";
    const reply = (digest: string) => [{ ...RELEASES_REPLY.find((r) => r.tag_name === "v0.2.0")!, assets: [{ name, digest, state: "uploaded", browser_download_url: `${DL}${name}` }] }];
    expect(downloadFile(parseReleases(reply(`sha256:${"ab".repeat(32)}`)), "windows")).toEqual({ name, url: `${DL}${name}`, sha256: "ab".repeat(32) });
    expect(downloadFile(parseReleases(reply("sha256:<b>")), "windows")).toEqual({ name, url: `${DL}${name}` });
  });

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

describe("installerDownloads", () => {
  it("adds up each release's installers by system, without the files updates and checks fetch", () => {
    const files = { "NeuralGTR-0.2.0-arm64.dmg": 7, "NeuralGTR-0.2.0-x64.dmg": 2, "NeuralGTR-darwin-arm64-0.2.0.zip": 90, "NeuralGTR-0.2.0-x64-Setup.exe": 12, "NeuralGTR-0.2.0-x64-full.nupkg": 90, "neuralgtr_0.2.0_amd64.deb": 3, "NeuralGTR-0.2.0-x64.AppImage": 4, "neuralgtr-ngtr-0.2.0.tgz": 90, "SHA256SUMS.txt": 90 };
    const reply = [{ ...RELEASES_REPLY.find((r) => r.tag_name === "v0.2.0")!, assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count, state: "uploaded", browser_download_url: `${DL}${name}` })) }];
    expect(installerDownloads(parseReleases(reply))).toEqual([{ version: "0.2.0", date: "2026-02-01", mac: 9, windows: 12, linux: 7 }]);
  });

  it("counts today's app's installers, but not the Mac archive its updates fetch or the package that leads apt to its new name", () => {
    const files = { "NeuralGTR-0.2.0-macos-aarch64.dmg": 5, "NeuralGTR-0.2.0-macos-aarch64.zip": 90, "NeuralGTR-0.2.0-windows-x86_64.exe": 6, "NeuralGTR-0.2.0-linux-x86_64.deb": 1, "NeuralGTR-0.2.0-linux-aarch64.tar.xz": 2, "NeuralGTR-Native-latest.json": 90, "neuralgtr-native_0.2.0_all.deb": 90 };
    const reply = [{ ...RELEASES_REPLY.find((r) => r.tag_name === "v0.2.0")!, assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count, state: "uploaded", browser_download_url: `${DL}${name}` })) }];
    expect(installerDownloads(parseReleases(reply))).toEqual([{ version: "0.2.0", date: "2026-02-01", mac: 5, windows: 6, linux: 3 }]);
  });

  it("adds up every release for the total since the first one, both Windows installers of old and new releases with it", () => {
    const of = (tag: string, files: Record<string, number>) => ({ ...RELEASES_REPLY.find((r) => r.tag_name === "v0.2.0")!, tag_name: tag, assets: Object.entries(files).map(([name, download_count]) => ({ name, download_count, state: "uploaded", browser_download_url: `${DL}${name}` })) });
    const reply = [of("v0.7.1", { "NeuralGTR-0.7.1-windows-x86_64.exe": 4, "NeuralGTR-0.7.1-windows-aarch64.exe": 1, "NeuralGTR-0.7.1-macos-aarch64.dmg": 3 }), of("v0.6.1", { "NeuralGTR-0.6.1-x64-Setup.exe": 15, "NeuralGTR-0.6.1-arm64-Setup.exe": 12, "neuralgtr_0.6.1_amd64.deb": 10 })];
    expect(allDownloads(installerDownloads(parseReleases(reply)))).toEqual({ mac: 3, windows: 32, linux: 10, total: 45 });
    expect(allDownloads([])).toEqual({ mac: 0, windows: 0, linux: 0, total: 0 });
  });
});
