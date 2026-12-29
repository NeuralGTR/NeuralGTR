import { describe, expect, it } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { parseReleases } from "./changelog";
import { electronRelease, feedAnswer } from "./update-feed";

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

/** A later release with the native app and ngtr only (docs/product/desktop-switch.md). */
const LATER = [
  {
    ...RELEASES.find((r) => r.tag === "v0.2.0")!,
    tag: "v0.9.0",
    date: "2027-03-01",
    assets: ["NeuralGTR-0.9.0-macos-aarch64.zip", "NeuralGTR-0.9.0-linux-x86_64.AppImage", "NeuralGTR-Native-latest.json", "neuralgtr-ngtr-0.9.0.tgz", "SHA256SUMS.txt"].map((name) => ({
      name,
      url: `https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.9.0/${name}`,
    })),
  },
  ...RELEASES,
];

describe("feedAnswer", () => {
  it.each([
    ["darwin-arm64", "RELEASES.json"],
    ["win32-x64", "RELEASES"],
    ["win32-x64", "NeuralGTR-0.2.0-full.nupkg"],
    ["linux-x64", "latest.json"],
    ["linux-x64", "notes.json"],
  ])("%s %s stays at the last release with the Electron app once later ones don't have it", (target, file) => {
    expect(electronRelease(LATER)?.tag).toBe("v0.2.0");
    const now = feedAnswer(RELEASES, target, file, "0.2.0");
    expect(now.kind).not.toBe("not-found");
    const later = feedAnswer(LATER, target, file, "0.2.0");
    // Only that there is a new app to move to is news.
    if (file === "latest.json") expect(now).not.toHaveProperty("body.native");
    const native = { native: { version: "0.9.0", url: LATER[0].url } };
    expect(later).toEqual(file === "latest.json" ? { ...now, body: { ...(now as { body: object }).body, ...native } } : now);
  });

  // The release that has both apps, under one tag: the Electron app's last version is offered first, and that one moves from there.
  it.each(["darwin-arm64", "win32-x64", "linux-x64"])("%s: a release with both apps is its next version and names the new app", (target) => {
    const both = RELEASES.map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, ...LATER[0].assets.map((a) => ({ ...a, name: a.name.replace("0.9.0", "0.2.0") }))] } : r));
    const said = feedAnswer(both, target, "latest.json") as { body: { version: string; url: string } };
    expect(said.body).toMatchObject({ version: "0.2.0", native: { version: "0.2.0", url: said.body.url } });
    for (const file of target === "darwin-arm64" ? ["RELEASES.json"] : target === "win32-x64" ? ["RELEASES", "NeuralGTR-0.2.0-full.nupkg"] : []) {
      expect(feedAnswer(both, target, file, "0.1.0")).toEqual(feedAnswer(RELEASES, target, file, "0.1.0"));
    }
  });

  // The admin console's rollout (lib/desktop/rollout.ts), in latest.json only; left out when the server has none.
  it("sends the rollout length, 0 once the release went to everyone", () => {
    const body = (rollout?: { days: number; releasedToAll: string | null }) => (feedAnswer(RELEASES, "linux-x64", "latest.json", null, rollout) as { body: object }).body;
    expect(body()).not.toHaveProperty("rolloutDays");
    expect(body({ days: 3, releasedToAll: null })).toMatchObject({ rolloutDays: 3 });
    expect(body({ days: 3, releasedToAll: "0.1.1" })).toMatchObject({ rolloutDays: 3 });
    expect(body({ days: 3, releasedToAll: "0.2.0" })).toMatchObject({ rolloutDays: 0 });
  });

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

  it("macOS: each processor's own zip once the release has them", () => {
    const own = RELEASES.map((r) =>
      r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, ...["arm64", "x64"].map((a) => ({ name: `NeuralGTR-darwin-${a}-0.2.0.zip`, url: `${DL}NeuralGTR-darwin-${a}-0.2.0.zip` }))] } : r,
    );
    for (const arch of ["arm64", "x64"]) {
      expect(feedAnswer(own, `darwin-${arch}`, "RELEASES.json", "0.1.0")).toMatchObject({ body: { releases: [{ updateTo: { url: `${DL}NeuralGTR-darwin-${arch}-0.2.0.zip` } }] } });
    }
  });

  it("Windows: the delta package too, when the release has one", () => {
    const withDelta = RELEASES.map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, { name: "NeuralGTR-0.2.0-x64-delta.nupkg", url: `${DL}NeuralGTR-0.2.0-x64-delta.nupkg` }] } : r));
    expect(feedAnswer(withDelta, "win32-x64", "NeuralGTR-0.2.0-delta.nupkg")).toEqual({ kind: "redirect", url: `${DL}NeuralGTR-0.2.0-x64-delta.nupkg` });
    expect(feedAnswer(withDelta, "win32-arm64", "NeuralGTR-0.2.0-delta.nupkg")).toEqual({ kind: "not-found" });
  });

  it("Linux: the AppImage and the checksums, once the release has both", () => {
    const names = ["NeuralGTR-0.2.0-arm64.AppImage", "SHA256SUMS.txt"];
    const full = RELEASES.map((r) => (r.tag === "v0.2.0" ? { ...r, assets: [...r.assets, ...names.map((name) => ({ name, url: `${DL}${name}` }))] } : r));
    expect(feedAnswer(full, "linux-arm64", "latest.json")).toMatchObject({ body: { appimage: `${DL}NeuralGTR-0.2.0-arm64.AppImage`, sums: `${DL}SHA256SUMS.txt` } });
    expect((feedAnswer(full, "linux-x64", "latest.json") as { body: object }).body).not.toHaveProperty("appimage");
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
    // the newest version, its page and day, for every system
    ["linux-x64", "latest.json", { kind: "json", body: { version: "0.2.0", name: "Local models", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0", date: "2026-02-01" } }],
    ["win32-arm64", "latest.json", { kind: "json", body: { version: "0.2.0", name: "Local models", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0", date: "2026-02-01" } }],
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

describe("notes.json: the notes the app picks what changed from", () => {
  const notes = (current: string | null) => feedAnswer(RELEASES, "darwin-arm64", "notes.json", current);
  const versions = (a: ReturnType<typeof feedAnswer>) => (a.kind === "json" ? (a.body as { releases: { version: string }[] }).releases.map((r) => r.version) : a.kind);

  it.each([
    // (v0.1.1 links outside GitHub, so parseReleases dropped it; v0.3.0-beta.1 is a pre-release and v0.3.0 a draft)
    ["every stable release up to the running one, newest first", "0.2.0", ["0.2.0", "0.1.0"]],
    ["never a release newer than the running one", "0.1.0", ["0.1.0"]],
    ["no pre-release or draft", "0.3.0", ["0.2.0", "0.1.0"]],
    ["no running version, no answer", null, "not-found"],
    ["a bad one neither", "../x", "not-found"],
  ])("%s", (_, current, want) => {
    expect(versions(notes(current))).toEqual(want);
  });

  it("gives each release's title, day, page and notes as written", () => {
    const a = notes("0.2.0") as { body: { version: string; releases: unknown[] } };
    expect(a.body.version).toBe("0.2.0");
    expect(a.body.releases[0]).toEqual({ version: "0.2.0", name: "Local models", date: "2026-02-01", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.2.0", notes: expect.stringContaining("your own computer") });
  });
});
