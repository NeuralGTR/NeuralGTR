// Fetches the ripgrep the app bundles for the agent's grep tool (docs/product/code.md#search): the project's own
// release build for each processor given (default: this one), pinned with its SHA-256 in ripgrep.json, as
// build/bin/<arch>/rg[.exe] with its license, and build/bin/rg[.exe] for this computer, which the app from source and ngtr
// use. app/packaging puts the matching one in each package. `node scripts/fetch-ripgrep.mjs x64 arm64`.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pinnedArchive } from "./pinned-archive.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pin = JSON.parse(readFileSync(path.join(root, "ripgrep.json"), "utf8"));
const exe = process.platform === "win32" ? "rg.exe" : "rg";

const arches = process.argv.slice(2).length ? process.argv.slice(2) : [process.arch];
for (const arch of arches) {
  const entry = pin.archives[`${process.platform}-${arch}`];
  if (!entry) throw new Error(`fetch-ripgrep: no ripgrep build pinned for ${process.platform}-${arch}`);
  const file = await pinnedArchive(`https://github.com/BurntSushi/ripgrep/releases/download/${pin.release}/${entry.file}`, entry);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "ripgrep-"));
  try {
    // bsdtar (macOS, Windows) reads zips too; Linux only gets .tar.gz.
    execFileSync("tar", ["-xf", file, "-C", tmp]);
    const dir = path.join(tmp, readdirSync(tmp)[0]);
    const out = path.join(root, "build", "bin", arch);
    mkdirSync(out, { recursive: true });
    copyFileSync(path.join(dir, exe), path.join(out, exe));
    copyFileSync(path.join(dir, "LICENSE-MIT"), path.join(out, "rg-LICENSE.txt"));
    if (arch === process.arch) {
      execFileSync(path.join(out, exe), ["--version"], { stdio: "ignore", timeout: 30_000 });
      copyFileSync(path.join(out, exe), path.join(root, "build", "bin", exe));
    }
    console.log(`ripgrep ${pin.release} (${entry.file}) -> build/bin/${arch}/${exe}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
