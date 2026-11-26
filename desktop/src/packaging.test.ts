// The Linux packages made outside Forge (packaging/: Flatpak, Snap, AUR; docs/product/desktop.md#builds) describe the
// same app: one version, one app id, and every file they install is in the repository.
import { existsSync, readFileSync } from "node:fs";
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
