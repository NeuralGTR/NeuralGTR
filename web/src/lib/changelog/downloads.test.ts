import { describe, expect, it } from "vitest";

import { allDownloads } from "@/lib/analytics/installs";
import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { DOWNLOAD_PACKAGES, downloadFile, downloadTarget, installerDownloads, isDownloadPackage } from "./downloads";

/**
 * The website's one-click downloads (lib/changelog/downloads.ts): each package goes to its file of the latest stable
 * release, or to that release's page when the release has no such file. In the fixture that release is v0.2.0.
 */
const RELEASES = parseReleases(RELEASES_REPLY);
const DL = "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.2.0/";
const PAGE = "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0";

describe("downloadTarget", () => {
  const files = { mac: "macos-aarch64.dmg", "mac-intel": "macos-x86_64.dmg", windows: "windows-x86_64.exe", "windows-arm": "windows-aarch64.exe", "linux-deb": "linux-x86_64.deb", "linux-deb-arm": "linux-aarch64.deb", "linux-rpm": "linux-x86_64.rpm", "linux-rpm-arm": "linux-aarch64.rpm", "linux-appimage": "linux-x86_64.AppImage", "linux-appimage-arm": "linux-aarch64.AppImage" };
  const whole = RELEASES.map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, ...Object.values(files).map((f) => ({ name: `NeuralGTR-0.2.0-${f}`, url: `${DL}NeuralGTR-0.2.0-${f}` }))] } : r));

  it.each(DOWNLOAD_PACKAGES)("%s is its own file, else the release's page", (p) => {
    expect(downloadTarget(whole, p)).toBe(`${DL}NeuralGTR-0.2.0-${files[p]}`);
    expect(downloadTarget(RELEASES, p)).toBe(PAGE);
  });

  it("knows a file's SHA-256 from GitHub, and nothing that isn't one", () => {
    const name = "NeuralGTR-0.2.0-windows-x86_64.exe";
    const reply = (digest: string) => [{ ...RELEASES_REPLY.find((r) => r.tag_name === "v0.2.0")!, assets: [{ name, digest, state: "uploaded", browser_download_url: `${DL}${name}` }] }];
    expect(downloadFile(parseReleases(reply(`sha256:${"ab".repeat(32)}`)), "windows")).toEqual({ name, url: `${DL}${name}`, sha256: "ab".repeat(32) });
    expect(downloadFile(parseReleases(reply("sha256:<b>")), "windows")).toEqual({ name, url: `${DL}${name}` });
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
