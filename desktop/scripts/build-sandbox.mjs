// Builds the Windows command sandbox (desktop/native/sandbox-win, docs/product/code.md#the-sandbox-on-windows) with
// cargo: build/bin/<arch>/ngtr-sandbox.exe for each processor given (default: this one), and build/bin/ngtr-sandbox.exe
// for this computer, which the app from source and ngtr use. app/packaging puts the matching one in each Windows package.
// Only on Windows (elsewhere the sandbox is the system's own); `node scripts/build-sandbox.mjs x64 arm64`.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const crate = path.join(root, "native", "sandbox-win");
const TARGETS = { x64: "x86_64-pc-windows-msvc", arm64: "aarch64-pc-windows-msvc" };

if (process.platform !== "win32") {
  console.log("build-sandbox: not Windows, nothing to build");
  process.exit(0);
}
const arches = process.argv.slice(2).length ? process.argv.slice(2) : [process.arch];
for (const arch of arches) {
  const target = TARGETS[arch];
  if (!target) throw new Error(`build-sandbox: no Windows target for ${arch}`);
  execFileSync("cargo", ["build", "--release", "--locked", "--target", target], { cwd: crate, stdio: "inherit" });
  const out = path.join(root, "build", "bin", arch);
  mkdirSync(out, { recursive: true });
  copyFileSync(path.join(crate, "target", target, "release", "ngtr-sandbox.exe"), path.join(out, "ngtr-sandbox.exe"));
  if (arch === process.arch) copyFileSync(path.join(out, "ngtr-sandbox.exe"), path.join(root, "build", "bin", "ngtr-sandbox.exe"));
  console.log(`ngtr-sandbox (${arch}) -> build/bin/${arch}/ngtr-sandbox.exe`);
}
