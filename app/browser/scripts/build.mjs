// Builds the browser engine into build/ngtr-browser.app: Chromium as pinned in chromium.json, fetched once and checked, with
// our two programs. `node scripts/build.mjs [--release]`; `--fetch` stops after Chromium, for cargo's own checks:
//   CEF_PATH="$PWD/build/chromium" cargo clippy --all-targets --locked -- -D warnings
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { pinnedArchive } from "../../../desktop/scripts/pinned-archive.mjs";

const root = path.resolve(import.meta.dirname, "..");
const build = path.join(root, "build");
const pin = JSON.parse(readFileSync(path.join(root, "chromium.json"), "utf8"));
const entry = pin.archives[`${process.platform}-${process.arch}`];
if (!entry) throw new Error(`The browser engine isn't built for ${process.platform}-${process.arch} yet.`);
const chromium = path.join(build, "chromium");

if (!existsSync(path.join(chromium, "archive.json")) || JSON.parse(readFileSync(path.join(chromium, "archive.json"), "utf8")).name !== entry.file) {
  const file = await pinnedArchive(pin.from + encodeURIComponent(entry.file), entry);
  mkdirSync(build, { recursive: true });
  const fresh = mkdtempSync(path.join(build, "fetch-"));
  execFileSync("tar", ["-xf", file, "-C", fresh]);
  const all = path.join(fresh, readdirSync(fresh)[0]);
  // The cef crate looks for the parts at the top, and for this file, which says that they fit it.
  for (const name of readdirSync(path.join(all, "Release"))) renameSync(path.join(all, "Release", name), path.join(all, name));
  writeFileSync(path.join(all, "archive.json"), JSON.stringify({ type: "minimal", name: entry.file, sha1: "" }));
  rmSync(chromium, { recursive: true, force: true });
  renameSync(all, chromium);
  rmSync(fresh, { recursive: true });
}
if (process.argv.includes("--fetch")) process.exit(0);

const release = process.argv.includes("--release");
execFileSync("cargo", ["build", "--locked", ...(release ? ["--release"] : [])], { cwd: root, stdio: "inherit", env: { ...process.env, CEF_PATH: chromium } });
const target = path.join(process.env.CARGO_TARGET_DIR ?? path.join(root, "target"), release ? "release" : "debug");

const list = (name, id) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>${name}</string><key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string><key>LSUIElement</key><string>1</string>
</dict></plist>
`;
function bundle(at, name, id, program) {
  mkdirSync(path.join(at, "Contents/MacOS"), { recursive: true });
  cpSync(program, path.join(at, "Contents/MacOS", name));
  writeFileSync(path.join(at, "Contents/Info.plist"), list(name, id));
}
// Signed for this computer only: a package signs it again.
const sign = (what) => execFileSync("codesign", ["--sign", "-", "--force", what], { stdio: "ignore" });

const app = path.join(build, "ngtr-browser.app");
rmSync(app, { recursive: true, force: true });
bundle(app, "ngtr-browser", "com.neuralgtr.browser-engine", path.join(target, "ngtr-browser"));
const frameworks = path.join(app, "Contents/Frameworks");
mkdirSync(frameworks);
execFileSync("cp", ["-cR", path.join(chromium, "Chromium Embedded Framework.framework"), frameworks]);
// Chromium looks for one for each kind of process, by these names.
for (const kind of ["", " (GPU)", " (Renderer)", " (Plugin)", " (Alerts)"]) {
  const name = `ngtr-browser Helper${kind}`;
  const at = path.join(frameworks, `${name}.app`);
  bundle(at, name, `com.neuralgtr.browser-engine.helper${kind.replace(/[ ()]/g, "").toLowerCase()}`, path.join(target, "ngtr-browser-helper"));
  sign(at);
}
sign(app);
console.log(path.relative(process.cwd(), app));
