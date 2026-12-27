// The Linux packages made outside Forge (packaging/: Flatpak, Snap, AUR; docs/product/desktop.md#builds) describe the
// same app: one version, one app id, and every file they install is in the repository.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");
const version = (JSON.parse(read("package.json")) as { version: string }).version;

describe("Linux packages", () => {
  it("carry the app's version", () => {
    const cases: [string, RegExp][] = [
      ["packaging/snap/snapcraft.yaml", /^version: "([^"]+)"$/m],
      ["packaging/aur/PKGBUILD", /^pkgver=(\S+)$/m],
      ["packaging/aur/.SRCINFO", /^\tpkgver = (\S+)$/m],
      ["packaging/flatpak/com.neuralgtr.desktop.metainfo.xml", /<release version="([^"]+)"/],
    ];
    for (const [file, re] of cases) expect(re.exec(read(file))?.[1], file).toBe(version);
  });

  it("name the Flatpak one way and ship every file its manifest lists", () => {
    const manifest = read("packaging/flatpak/com.neuralgtr.desktop.yml");
    const id = /^app-id: (\S+)$/m.exec(manifest)?.[1];
    expect(id).toBe("com.neuralgtr.desktop");
    expect(read("packaging/flatpak/com.neuralgtr.desktop.metainfo.xml")).toContain(`<id>${id}</id>`);
    expect(read("packaging/flatpak/com.neuralgtr.desktop.desktop")).toContain(`Icon=${id}\n`);
    const files = [...manifest.matchAll(/- type: file\n\s+path: (\S+)/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(existsSync(path.join(root, "packaging/flatpak", f)), f).toBe(true);
    // The app folders come from make:linux, for both processors.
    expect(manifest).toContain("path: ../../out/NeuralGTR-linux-x64");
    expect(manifest).toContain("path: ../../out/NeuralGTR-linux-arm64");
  });

  it("reach the folder where the two desktop apps meet, ~/.neuralgtr", () => {
    // A strict Snap doesn't see hidden folders of the home folder, and a Flatpak only what its manifest names.
    for (const f of ["packaging/snap/snapcraft.yaml", "../app/packaging/linux/snapcraft.yaml"]) expect(read(f), f).toMatch(/^confinement: classic$/m);
    for (const f of ["packaging/flatpak/com.neuralgtr.desktop.yml", "../app/packaging/linux/com.neuralgtr.native.yml"]) {
      expect(read(f), f).toMatch(/^ +- --filesystem=host$/m);
      expect(read(f), f).not.toMatch(/--(nofilesystem|persist)=/);
    }
  });

  it("let both Flatpaks ask whether a screen reader is on", () => {
    // Without it the apps never tell a screen reader what is on their windows.
    for (const f of ["packaging/flatpak/com.neuralgtr.desktop.yml", "../app/packaging/linux/com.neuralgtr.native.yml"]) expect(read(f), f).toMatch(/^ +- --talk-name=org\.a11y\.Bus$/m);
  });

  it("ask for the library the bundled llama-server needs", async () => {
    const { default: forge } = (await import("../forge.config.js")) as unknown as {
      default: { makers: { name: string; config: { options?: { depends?: string[]; requires?: string[] } } }[] };
    };
    const maker = (name: string) => forge.makers.find((m) => m.name === `@electron-forge/maker-${name}`)?.config.options;
    expect(maker("deb")?.depends).toContain("libgomp1");
    expect(maker("rpm")?.requires).toContain("libgomp.so.1()(64bit)");
    expect(read("packaging/aur/PKGBUILD")).toMatch(/^depends=\(.*'libgomp'/m);
    expect(read("packaging/snap/snapcraft.yaml")).toContain("stage-packages: [libgomp1]");
  });

  it("keep the AUR package's .SRCINFO in step with its PKGBUILD's sources and dependencies", () => {
    const pkgbuild = read("packaging/aur/PKGBUILD");
    const srcinfo = read("packaging/aur/.SRCINFO");
    const list = (name: string) => (new RegExp(`^${name}=\\(([^)]*)\\)`, "m").exec(pkgbuild)?.[1].match(/'[^']*'/g) ?? []).map((s) => s.slice(1, -1));
    for (const key of ["depends", "provides", "conflicts", "source"]) {
      const want = list(key);
      expect(want.length, key).toBeGreaterThan(0);
      expect([...srcinfo.matchAll(new RegExp(`^\\t${key} = (.*)$`, "gm"))].map((m) => m[1]), key).toEqual(want);
    }
    for (const f of list("source").filter((s) => s !== "LICENSE")) expect(existsSync(path.join(root, "packaging/aur", f)), f).toBe(true);
  });
});

// docs/product/local-models.md#the-bundled-llama-server: every package the make scripts build carries llama-server, so
// each system and processor has an archive pinned to one release build and a SHA-256.
describe("the bundled llama-server", () => {
  const pin = JSON.parse(read("llama-server.json")) as { build: string; archives: Record<string, { file: string; sha256: string }> };
  it.each(["darwin-arm64", "darwin-x64", "win32-x64", "win32-arm64", "linux-x64", "linux-arm64"])("is pinned for %s", (key) => {
    const a = pin.archives[key];
    expect(a, key).toBeDefined();
    expect(a.file.startsWith(`llama-${pin.build}-bin-`), a.file).toBe(true);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is fetched by every make script before packaging, and ripgrep with it", () => {
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    for (const name of ["make", "make:mac", "make:win", "make:linux"]) expect(scripts[name], name).toMatch(/fetch-llama\.mjs[^&]*&& node scripts\/fetch-ripgrep\.mjs[^&]*&& electron-forge make/);
  });
});

// docs/product/desktop.md#homebrew: the tap's formula and cask (copied to NeuralGTR/homebrew-tap at each release) carry the
// version being released, with a SHA-256 for its file.
describe("the Homebrew tap", () => {
  it.each<[string, RegExp]>([
    ["packaging/homebrew/Formula/ngtr.rb", /^\s*url "https:\/\/registry\.npmjs\.org\/@neuralgtr\/ngtr\/-\/ngtr-([^"]+)\.tgz"$/m],
    ["packaging/homebrew/Casks/neuralgtr.rb", /^\s*version "([^"]+)"$/m],
  ])("%s is the app's version, with a SHA-256", (file, re) => {
    const text = read(file);
    expect(re.exec(text)?.[1], file).toBe(version);
    expect(text, file).toMatch(/^\s*sha256 (?:"[0-9a-f]{64}"$|arm: +"[0-9a-f]{64}",\n\s*intel: "[0-9a-f]{64}"$)/m);
  });

  it("scripts/homebrew.mjs writes a release's version and checksums, one zip per Mac processor", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homebrew-"));
    const [a, b, c] = ["a", "b", "c"].map((x) => x.repeat(64));
    writeFileSync(path.join(dir, "SHA256SUMS.txt"), `${a}  NeuralGTR-darwin-arm64-${version}.zip\n${b}  NeuralGTR-darwin-x64-${version}.zip\n${c}  neuralgtr-ngtr-${version}.tgz\n`);
    execFileSync(process.execPath, ["scripts/homebrew.mjs", dir, path.join(dir, "tap")]);
    const cask = readFileSync(path.join(dir, "tap", "Casks", "neuralgtr.rb"), "utf8");
    expect(cask).toMatch(/^\s*arch arm: "arm64", intel: "x64"$/m);
    expect(cask).toContain(`sha256 arm:   "${a}",`);
    expect(cask).toContain(`intel: "${b}"`);
    expect(cask).toContain('url "https://github.com/NeuralGTR/NeuralGTR/releases/download/v#{version}/NeuralGTR-darwin-#{arch}-#{version}.zip"\n');
    expect(cask).not.toContain("universal");
    expect(readFileSync(path.join(dir, "tap", "Formula", "ngtr.rb"), "utf8")).toContain(`sha256 "${c}"`);
    rmSync(dir, { recursive: true, force: true });
  });

  it("the cask is the native app's once a release has it, and never deletes the earlier app's data", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homebrew-"));
    const [a, b, c] = ["a", "b", "c"].map((x) => x.repeat(64));
    const electron = ["arm64", "x64"].map((cpu) => `${c}  NeuralGTR-darwin-${cpu}-${version}.zip\n`).join("");
    writeFileSync(path.join(dir, "SHA256SUMS.txt"), `${electron}${a}  NeuralGTR-${version}-macos-aarch64.zip\n${b}  NeuralGTR-${version}-macos-x86_64.zip\n${c}  neuralgtr-ngtr-${version}.tgz\n`);
    execFileSync(process.execPath, ["scripts/homebrew.mjs", dir, path.join(dir, "tap")]);
    const cask = readFileSync(path.join(dir, "tap", "Casks", "neuralgtr.rb"), "utf8");
    expect(cask).toContain(`version "${version}"`);
    expect(cask).toContain(`sha256 arm:   "${a}",\n         intel: "${b}"\n`);
    expect(cask).toContain('/v#{version}/NeuralGTR-#{version}-macos-#{arch}.zip"\n');
    expect(cask).not.toContain('"~/Library/Application Support/NeuralGTR"');
    rmSync(dir, { recursive: true, force: true });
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
