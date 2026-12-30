// Builds the terminal service (desktop/native/terminal, docs/product/code.md#terminal) with cargo:
// build/bin/<arch>/ngtr-terminal[.exe] for each processor given (default: this one), and build/bin/ngtr-terminal[.exe]
// for this computer, which the app from source and ngtr use. app/packaging puts the matching one in each package.
// `node scripts/build-terminal.mjs x64 arm64`; each target needs `rustup target add <triple>`, and on Linux the
// arm64 build from an x64 machine needs gcc-aarch64-linux-gnu (its linker).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const crate = path.join(root, "native", "terminal");
const TARGETS = {
  darwin: { x64: "x86_64-apple-darwin", arm64: "aarch64-apple-darwin" },
  linux: { x64: "x86_64-unknown-linux-gnu", arm64: "aarch64-unknown-linux-gnu" },
  win32: { x64: "x86_64-pc-windows-msvc", arm64: "aarch64-pc-windows-msvc" },
}[process.platform];
if (!TARGETS) throw new Error(`build-terminal: no targets for ${process.platform}`);
const exe = process.platform === "win32" ? "ngtr-terminal.exe" : "ngtr-terminal";
const env = { ...process.env };
if (process.platform === "linux" && process.arch !== "arm64") env.CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER ??= "aarch64-linux-gnu-gcc";

const arches = process.argv.slice(2).length ? process.argv.slice(2) : [process.arch];
for (const arch of arches) {
  const target = TARGETS[arch];
  if (!target) throw new Error(`build-terminal: no ${process.platform} target for ${arch}`);
  execFileSync("cargo", ["build", "--release", "--locked", "--target", target], { cwd: crate, stdio: "inherit", env });
  const out = path.join(root, "build", "bin", arch);
  mkdirSync(out, { recursive: true });
  copyFileSync(path.join(crate, "target", target, "release", exe), path.join(out, exe));
  if (arch === process.arch) copyFileSync(path.join(out, exe), path.join(root, "build", "bin", exe));
  console.log(`ngtr-terminal (${arch}) -> build/bin/${arch}/${exe}`);
}
