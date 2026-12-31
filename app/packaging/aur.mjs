// The Arch package's recipe, for `linux.mjs aur` and for a release (docs/product/desktop-core.md#flatpak-snap-and-arch): PKGBUILD and .SRCINFO, which
// the AUR wants beside it. makepkg takes the .deb files from the release, and only with these sums.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const aurName = (version) => `NeuralGTR-${version}-linux-aur.tar.gz`;

/** Writes both files into `dir`. `debs`: the folder with the .deb files. `whole`: refuses when one is missing; else its sum is left open, for a trial on the other processor. */
export function writeAur(dir, version, debs, { whole = false } = {}) {
  const sums = Object.fromEntries(
    ["x86_64", "aarch64"].map((cpu) => {
      const deb = path.join(debs, `NeuralGTR-${version}-linux-${cpu}.deb`);
      if (existsSync(deb)) return [cpu, createHash("sha256").update(readFileSync(deb)).digest("hex")];
      if (whole) throw new Error(`${path.basename(deb)} is missing, for the Arch package.`);
      return [cpu, "SKIP"];
    }),
  );
  for (const [from, to] of [["PKGBUILD", "PKGBUILD"], ["SRCINFO", ".SRCINFO"]]) {
    const text = readFileSync(path.join(import.meta.dirname, "linux", from), "utf8");
    // A hyphen isn't allowed in Arch's versions, and a test version has one.
    const filled = text.replaceAll("@PKGVER@", version.replaceAll("-", "_")).replaceAll("@VERSION@", version).replace(/@SUM_(x86_64|aarch64)@/g, (_, cpu) => sums[cpu]);
    writeFileSync(path.join(dir, to), filled);
  }
}

/** The recipe as one file of a release. */
export function packAur(release, version) {
  const near = mkdtempSync(path.join(os.tmpdir(), "aur-"));
  try {
    const dir = path.join(near, "neuralgtr-desktop-bin");
    mkdirSync(dir);
    writeAur(dir, version, release, { whole: true });
    execFileSync("tar", ["-czf", path.join(release, aurName(version)), "-C", near, "neuralgtr-desktop-bin"]);
  } finally {
    rmSync(near, { recursive: true, force: true });
  }
}
