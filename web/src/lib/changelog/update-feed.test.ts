import { describe, expect, it } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { feedAnswer } from "./update-feed";

/**
 * Contracts of the desktop app's update feed (docs/product/desktop.md#updates), from a GitHub releases reply: only the
 * latest stable release is offered, in each updater's own format, and every address is one of that release's files.
 * In the fixture the latest stable release is v0.2.0 (v0.3.0 is a draft, v0.3.0-beta.1 a pre-release).
 */
const RELEASES = parseReleases(RELEASES_REPLY);
const DL = "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.2.0/";

describe("parseReleases keeps a release's files", () => {
  it("only fully uploaded files on github.com", () => {
    const names = RELEASES.find((r) => r.tag === "v0.2.0")?.assets.map((a) => a.name);
    expect(names).toContain("RELEASES-x64");
    expect(names).not.toContain("half-uploaded.zip");
    expect(names).not.toContain("elsewhere.zip");
  });
});

describe("feedAnswer", () => {
  it("macOS: Squirrel.Mac's JSON pointing at the universal zip, for either processor", () => {
    for (const target of ["darwin-arm64", "darwin-x64"]) {
      const a = feedAnswer(RELEASES, target, "RELEASES.json", "0.1.0");
      expect(a).toMatchObject({
        kind: "json",
        body: { currentRelease: "0.2.0", releases: [{ version: "0.2.0", updateTo: { version: "0.2.0", name: "Local models", url: `${DL}NeuralGTR-darwin-universal-0.2.0.zip` } }] },
      });
      const notes = (a as { body: { releases: { updateTo: { notes: string } }[] } }).body.releases[0].updateTo.notes;
      expect(notes).not.toMatch(/[[\]#]/);
    }
  });

  it("macOS without a zip in the release: names the running version so nothing installs", () => {
    const bare = RELEASES.map((r) => ({ ...r, assets: [] }));
    expect(feedAnswer(bare, "darwin-arm64", "RELEASES.json", "0.1.0")).toEqual({ kind: "json", body: { currentRelease: "0.1.0", releases: [] } });
    expect(feedAnswer(bare, "darwin-arm64", "RELEASES.json", "not a version")).toEqual({ kind: "not-found" });
  });

  it.each([
    // Windows: the arch's list as is, then the package it names, redirected to that arch's file
    ["win32-x64", "RELEASES", { kind: "file", url: `${DL}RELEASES-x64` }],
    ["win32-arm64", "RELEASES", { kind: "file", url: `${DL}RELEASES-arm64` }],
    ["win32-x64", "NeuralGTR-0.2.0-full.nupkg", { kind: "redirect", url: `${DL}NeuralGTR-0.2.0-x64-full.nupkg` }],
    ["win32-arm64", "NeuralGTR-0.2.0-full.nupkg", { kind: "redirect", url: `${DL}NeuralGTR-0.2.0-arm64-full.nupkg` }],
    // an older or other version's package is never handed out
    ["win32-x64", "NeuralGTR-0.1.0-full.nupkg", { kind: "not-found" }],
    // Linux: the version and the release's page
    ["linux-x64", "latest.json", { kind: "json", body: { version: "0.2.0", name: "Local models", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0" } }],
    // anything else
    ["win32-ia32", "RELEASES", { kind: "not-found" }],
    ["darwin-arm64", "RELEASES", { kind: "not-found" }],
    ["linux-x64", "RELEASES.json", { kind: "not-found" }],
    ["../x", "latest.json", { kind: "not-found" }],
  ])("%s %s", (target, file, expected) => {
    expect(feedAnswer(RELEASES, target, file, "0.1.0")).toEqual(expected);
  });

  it("never offers a pre-release, and offers nothing before the first stable release", () => {
    const betas = RELEASES.filter((r) => r.prerelease);
    expect(feedAnswer(betas, "linux-x64", "latest.json")).toEqual({ kind: "not-found" });
    expect(feedAnswer(betas, "win32-x64", "RELEASES")).toEqual({ kind: "not-found" });
  });
});
