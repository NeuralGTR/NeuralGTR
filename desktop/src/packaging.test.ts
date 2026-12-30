// What the packages are made of (app/packaging, docs/product/desktop-core.md#packages): the versions and checksums that are pinned, and what
// the app's Linux packages must be able to reach.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");
const version = (JSON.parse(read("package.json")) as { version: string }).version;

describe("Linux packages", () => {
  const FLATPAK = "../app/packaging/linux/com.neuralgtr.NeuralGTR.yml";

  it("reach the folder where the app meets the earlier one, ~/.neuralgtr", () => {
    // A strict Snap doesn't see hidden folders of the home folder, and a Flatpak only what its manifest names.
    expect(read("../app/packaging/linux/snapcraft.yaml")).toMatch(/^confinement: classic$/m);
    expect(read(FLATPAK)).toMatch(/^ +- --filesystem=host$/m);
    expect(read(FLATPAK)).not.toMatch(/--(nofilesystem|persist)=/);
  });

  it("let the Flatpak ask whether a screen reader is on", () => {
    // Without it the app never tells a screen reader what is on its windows.
    expect(read(FLATPAK)).toMatch(/^ +- --talk-name=org\.a11y\.Bus$/m);
  });
});

// docs/product/local-models.md#the-bundled-llama-server: every package carries llama-server, so
// each system and processor has an archive pinned to one release build and a SHA-256.
describe("the bundled llama-server", () => {
  const pin = JSON.parse(read("llama-server.json")) as { build: string; archives: Record<string, { file: string; sha256: string }> };
  it.each(["darwin-arm64", "darwin-x64", "win32-x64", "win32-arm64", "linux-x64", "linux-arm64"])("is pinned for %s", (key) => {
    const a = pin.archives[key];
    expect(a, key).toBeDefined();
    expect(a.file.startsWith(`llama-${pin.build}-bin-`), a.file).toBe(true);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

// docs/product/desktop.md#homebrew: the tap's formula and cask (copied to NeuralGTR/homebrew-tap at each release) carry the
// version being released, with a SHA-256 for its file.
describe("the Homebrew tap", () => {
  it("has ngtr of the version being released, with a SHA-256", () => {
    const text = read("packaging/homebrew/Formula/ngtr.rb");
    expect(/^\s*url "https:\/\/registry\.npmjs\.org\/@neuralgtr\/ngtr\/-\/ngtr-([^"]+)\.tgz"$/m.exec(text)?.[1]).toBe(version);
    expect(text).toMatch(/^\s*sha256 "[0-9a-f]{64}"$/m);
  });

  it("gets a release's version and checksums from scripts/homebrew.mjs, and its cask never deletes the earlier app's data", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homebrew-"));
    const [a, b, c] = ["a", "b", "c"].map((x) => x.repeat(64));
    const sums = (text: string) => writeFileSync(path.join(dir, "SHA256SUMS.txt"), text);
    const write = () => execFileSync(process.execPath, ["scripts/homebrew.mjs", dir, path.join(dir, "tap")], { stdio: "pipe" });
    try {
      sums(`${a}  NeuralGTR-${version}-macos-aarch64.zip\n${b}  NeuralGTR-${version}-macos-x86_64.zip\n${c}  neuralgtr-ngtr-${version}.tgz\n`);
      write();
      const cask = readFileSync(path.join(dir, "tap", "Casks", "neuralgtr.rb"), "utf8");
      expect(cask).toContain(`version "${version}"`);
      expect(cask).toContain(`sha256 arm:   "${a}",\n         intel: "${b}"\n`);
      expect(cask).toContain('/v#{version}/NeuralGTR-#{version}-macos-#{arch}.zip"\n');
      expect(cask).not.toContain('"~/Library/Application Support/NeuralGTR"');
      expect(readFileSync(path.join(dir, "tap", "Formula", "ngtr.rb"), "utf8")).toContain(`sha256 "${c}"`);
      // A release without one of the zips gets no cask that can't be installed.
      sums(`${a}  NeuralGTR-${version}-macos-aarch64.zip\n${c}  neuralgtr-ngtr-${version}.tgz\n`);
      expect(write).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the bundled web server", () => {
  it("goes without the website's prerendered pages, and keeps the app's", async () => {
    const { withoutSite } = (await import("../scripts/without-site.mjs")) as { withoutSite: (out: string) => number };
    const out = mkdtempSync(path.join(os.tmpdir(), "ngtr-web-"));
    const app = path.join(out, ".next/server/app");
    const write = (f: string) => {
      mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
      writeFileSync(path.join(app, f), "");
    };
    try {
      expect(() => withoutSite(out)).toThrow();
      const kept = ["[locale]/docs/page.js", "de/app.html", "de/login.rsc", "de/pair/models.html", "en/app.segments/_tree.segment.rsc", "sitemap.xml.body"];
      const site = ["de.html", "pt-BR.segments/_tree.segment.rsc", "de/docs.html", "de/docs/install.html", "en/changelog/v0.1.0.rsc", "en/privacy-policy.meta"];
      [...kept, ...site].forEach(write);
      withoutSite(out);
      expect(kept.filter((f) => !existsSync(path.join(app, f)))).toEqual([]);
      expect(site.filter((f) => existsSync(path.join(app, f)))).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
