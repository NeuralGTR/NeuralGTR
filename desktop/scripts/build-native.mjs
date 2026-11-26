// Builds the Windows command sandbox, desktop/native/sandbox (docs/product/desktop.md#the-sandbox-on-windows), with
// cargo, for the processors named (x64, arm64; default: this computer's). Each lands in build/native/<arch>/, where
// forge.config.js packs it into the app's resources/bin. On Windows the one for this computer is also copied to
// build/bin/, where `npm start` finds it.
//
//   node scripts/build-native.mjs x64 arm64
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const crate = path.join(here, "..", "native", "sandbox");
const build = path.join(here, "..", "build");
const TARGETS = { x64: "x86_64-pc-windows-msvc", arm64: "aarch64-pc-windows-msvc" };

const archs = process.argv.slice(2).length ? process.argv.slice(2) : [process.arch];
for (const arch of archs) {
  const target = TARGETS[arch];
  if (!target) throw new Error(`No Windows target for ${arch}: use ${Object.keys(TARGETS).join(" or ")}.`);
  execFileSync("cargo", ["build", "--release", "--locked", "--target", target, "--manifest-path", path.join(crate, "Cargo.toml")], { stdio: "inherit" });
  const exe = path.join(crate, "target", target, "release", "ngtr-sandbox.exe");
  mkdirSync(path.join(build, "native", arch), { recursive: true });
  copyFileSync(exe, path.join(build, "native", arch, "ngtr-sandbox.exe"));
  if (process.platform === "win32" && arch === process.arch) {
    mkdirSync(path.join(build, "bin"), { recursive: true });
    copyFileSync(exe, path.join(build, "bin", "ngtr-sandbox.exe"));
  }
  console.log(`ngtr-sandbox.exe for ${arch} → build/native/${arch}/`);
}
