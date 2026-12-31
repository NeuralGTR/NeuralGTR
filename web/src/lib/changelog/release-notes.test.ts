import { describe, expect, it } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { releaseNotes } from "./release-notes";

/** The notes the app picks what changed from. In the fixture v0.2.0 is the latest stable release, v0.3.0 a draft and v0.3.0-beta.1 a pre-release. */
const RELEASES = parseReleases(RELEASES_REPLY);

describe("parseReleases keeps a release's files", () => {
  it("only fully uploaded files on github.com", () => {
    const names = RELEASES.find((r) => r.tag === "v0.2.0")?.assets.map((a) => a.name);
    expect(names).toContain("RELEASES-x64");
    expect(names).not.toContain("half-uploaded.zip");
    expect(names).not.toContain("elsewhere.zip");
  });
});

describe("releaseNotes", () => {
  it.each([
    // (v0.1.1 links outside GitHub, so parseReleases dropped it)
    ["every stable release up to the running one, newest first", "0.2.0", ["0.2.0", "0.1.0"]],
    ["never a release newer than the running one", "0.1.0", ["0.1.0"]],
    ["no pre-release or draft", "0.3.0", ["0.2.0", "0.1.0"]],
    ["no running version, no answer", null, undefined],
    ["a bad one neither", "../x", undefined],
  ])("%s", (_, current, want) => {
    expect(releaseNotes(RELEASES, current)?.releases.map((r) => r.version)).toEqual(want);
  });

  it("gives each release's title, day, page and notes as written", () => {
    const said = releaseNotes(RELEASES, "0.2.0")!;
    expect(said.version).toBe("0.2.0");
    expect(said.releases[0]).toEqual({ version: "0.2.0", name: "Local models", date: "2026-02-01", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0", notes: expect.stringContaining("your own computer") });
  });
});
