import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseReleases } from "./changelog";
import { linuxRepoAnswer } from "./linux-repo";
import { feedAnswer } from "./update-feed";

/**
 * Copies of the Electron app out there, once releases carry today's app alone (docs/product/desktop.md#updates): they get the
 * last Electron version, 0.7.0, from the addresses they were built with, and that version hears of the new app. The files are
 * those of the real release, and what reads the answer is what the released copies have.
 */

const NAMES = readFileSync(path.join(import.meta.dirname, "../../test/fixtures/github/release-0.7.0.txt"), "utf8").trim().split("\n");
/** Those a release still has: today's app, its repositories and its feed, `ngtr` and the checksums. */
const KEPT = NAMES.filter((n) => /^NeuralGTR-0\.7\.0-(?:linux|macos|windows)-|^native-|^NeuralGTR-Native-|^neuralgtr-ngtr-|^SHA256SUMS/.test(n));
const NEW = [...KEPT.map((n) => n.replace(/^native-/, "desktop-")), "NeuralGTR-latest.json", "neuralgtr-native_0.7.0_all.deb"];

const PAGE = "https://github.com/NeuralGTR/NeuralGTR/releases";
const release = (id: number, version: string, names: string[]) => ({
  id,
  tag_name: `v${version}`,
  name: `NeuralGTR ${version}`,
  body: "Notes",
  html_url: `${PAGE}/tag/v${version}`,
  draft: false,
  prerelease: false,
  published_at: `2026-12-${30 + id}T10:00:00Z`,
  assets: names.map((n) => n.replaceAll("0.7.0", version)).map((name) => ({ name, state: "uploaded", browser_download_url: `${PAGE}/download/v${version}/${name}` })),
});
const before = parseReleases([release(0, "0.7.0", NAMES)]);
const after = parseReleases([release(1, "0.7.1", NEW), release(0, "0.7.0", NAMES)]);

/** `parseLatest` as 0.7.0 has it (desktop/src/update-machine.ts at v0.7.0), without the parts for its own packages. 0.6.1's is the same without `native`. */
function released(json: unknown): { version: string; native: { version: string; url: string } | null } | null {
  const github = (v: unknown): v is string => typeof v === "string" && v.startsWith("https://github.com/");
  const nativeOf = (raw: unknown) => {
    const o = raw as Record<string, unknown> | null | undefined;
    return typeof o?.version === "string" && /^\d+\.\d+\.\d+$/.test(o.version) && o.url === `https://github.com/NeuralGTR/NeuralGTR/releases/tag/v${o.version}` ? { version: o.version, url: o.url } : null;
  };
  const o = json as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  const version = typeof o.version === "string" && /^\d+\.\d+\.\d+$/.test(o.version) ? o.version : null;
  const date = typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : null;
  if (!version || !date || !github(o.url)) return null;
  return { version, native: nativeOf(o.native) };
}

const FEED = [
  ["darwin-arm64", "RELEASES.json"],
  ["darwin-x64", "RELEASES.json"],
  ["win32-x64", "RELEASES"],
  ["win32-arm64", "RELEASES"],
  ["win32-x64", "NeuralGTR-0.7.0-full.nupkg"],
  ["win32-x64", "NeuralGTR-0.7.0-delta.nupkg"],
  ["win32-arm64", "NeuralGTR-0.7.0-full.nupkg"],
] as const;

describe("a release without the Electron app", () => {
  it("is what the test makes of the real one", () => {
    expect(NEW.length).toBeGreaterThan(30);
    expect(NEW.filter((n) => /nupkg|RELEASES|darwin|win32|^apt-|^rpm-/.test(n))).toEqual([]);
  });

  it.each(FEED)("leaves %s/%s on 0.7.0", (target, file) => {
    const answer = feedAnswer(after, target, file, "0.6.1");
    expect(answer).toEqual(feedAnswer(before, target, file, "0.6.1"));
    expect(answer.kind).not.toBe("not-found");
    expect(JSON.stringify(answer)).toContain("/v0.7.0/");
  });

  it.each(["darwin-arm64", "darwin-x64", "win32-x64", "win32-arm64", "linux-x64", "linux-arm64"])("brings %s to 0.7.0, which hears of the new app", (target) => {
    const answer = feedAnswer(after, target, "latest.json", null, { days: 0, releasedToAll: null });
    const body = answer.kind === "json" ? (answer.body as Record<string, unknown>) : null;
    expect(released(body)).toEqual({ version: "0.7.0", native: { version: "0.7.1", url: `${PAGE}/tag/v0.7.1` } });
    // An AppImage replaces itself with these.
    if (target.startsWith("linux"))
      expect(body).toMatchObject({ appimage: `${PAGE}/download/v0.7.0/NeuralGTR-0.7.0-${target.slice(6)}.AppImage`, sums: `${PAGE}/download/v0.7.0/SHA256SUMS.txt` });
  });

  it("leaves every file of the old Linux repositories where it was", () => {
    const paths = NAMES.flatMap((n): [string, string[]][] => {
      if (n.startsWith("apt-")) return [["apt", ["dists", "stable", ...n.slice(4).split("_")]]];
      if (n.startsWith("rpm-repodata_")) return [["rpm", ["repodata", n.slice(13)]]];
      if (/^neuralgtr_.*\.deb$/.test(n)) return [["apt", ["pool", "main", "n", "neuralgtr", n]]];
      return /^neuralgtr-0.*\.rpm$/.test(n) ? [["rpm", [n]]] : [];
    });
    expect(paths.length).toBe(16);
    for (const [repo, at] of paths) {
      expect(linuxRepoAnswer(after, repo, at), at.join("/")).toEqual({ kind: "redirect", url: expect.stringContaining("/v0.7.0/") as string });
    }
    // Today's app's are the newer release's, also for its version 0.7.0, which asks at the old address.
    for (const repo of ["desktop", "native"]) expect(linuxRepoAnswer(after, repo, ["apt", "dists", "stable", "InRelease"])).toMatchObject({ url: `${PAGE}/download/v0.7.1/desktop-apt-InRelease` });
  });
});
