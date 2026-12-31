// Builds the browser engine into build/ngtr-browser.app, or on Linux and Windows into the folder build/ngtr-browser: Chromium as
// pinned in chromium.json, fetched once and checked, with our programs. `node scripts/build.mjs [--release]`; `--made-up-devices` is
// for tests on a machine without a microphone, and never for a release. `--fetch` stops after Chromium, for cargo's own checks:
//   CEF_PATH="$PWD/build/chromium" cargo clippy --all-targets --locked -- -D warnings
import { execFileSync } from "node:child_process";
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { pinnedArchive } from "../../../desktop/scripts/pinned-archive.mjs";

const root = path.resolve(import.meta.dirname, "..");
const build = path.join(root, "build");
const pin = JSON.parse(readFileSync(path.join(root, "chromium.json"), "utf8"));
const entry = pin.archives[`${process.platform}-${process.arch}`];
if (!entry) throw new Error(`The browser engine isn't built for ${process.platform}-${process.arch} yet.`);
const chromium = path.join(build, "chromium");

/** Puts an archive's parts where the cef crate looks for them, unless they are there. */
async function unpacked(at, entry) {
  const says = path.join(at, "archive.json");
  // Our own build has the name of the CEF project's, so the checksum says which one is there.
  if (existsSync(says) && JSON.parse(readFileSync(says, "utf8")).sha256 === entry.sha256) return;
  const file = await pinnedArchive(entry.from + encodeURIComponent(entry.file), entry);
  mkdirSync(build, { recursive: true });
  const fresh = mkdtempSync(path.join(build, "fetch-"));
  // Windows' own, as the one that comes with Git takes the drive's letter for another computer.
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", file, "-C", fresh]);
  const all = path.join(fresh, readdirSync(fresh)[0]);
  // The cef crate looks for the parts at the top, and for this file, which says that they fit it.
  for (const part of ["Release", "Resources"].map((n) => path.join(all, n)).filter(existsSync)) {
    for (const name of readdirSync(part)) renameSync(path.join(part, name), path.join(all, name));
  }
  // It comes with 1.2 GB of names for debugging.
  if (process.platform === "linux") execFileSync("strip", ["--strip-unneeded", path.join(all, "libcef.so")]);
  writeFileSync(path.join(all, "archive.json"), JSON.stringify({ type: "minimal", name: entry.file, sha1: "", sha256: entry.sha256 }));
  rmSync(at, { recursive: true, force: true });
  mkdirSync(path.dirname(at), { recursive: true });
  renameSync(all, at);
  rmSync(fresh, { recursive: true });
}
await unpacked(chromium, entry);
// Where the crate is made for an older one it wants that one's headers and libraries, and would fetch them by itself, checked by a SHA-1 of
// the server they come from. In the folder where it looks for them first are those that we pinned. Nothing in the package is from there
// but the small part of CEF that is linked into our programs.
if (pin.crate) {
  const system = { darwin: "macos", win32: "windows" }[process.platform] ?? process.platform;
  const its = pin.crate.archives[`${process.platform}-${process.arch}`];
  await unpacked(path.join(chromium, pin.crate.release.split("+")[0], `cef_${system}_${process.arch === "arm64" ? "aarch64" : "x86_64"}`), { from: pin.crate.from, ...its });
}
if (process.argv.includes("--fetch")) process.exit(0);

const windows = process.platform === "win32";
const release = process.argv.includes("--release");
// On Windows Chromium's starter loads the engine as a DLL (src/windows.rs).
const what = windows ? ["rustc", "--lib", "--crate-type", "cdylib"] : ["build"];
execFileSync("cargo", [...what, "--locked", ...(release ? ["--release"] : []), ...(process.argv.includes("--made-up-devices") ? ["--features", "made-up-devices"] : [])], { cwd: root, stdio: "inherit", env: { ...process.env, CEF_PATH: chromium, CEF_DOWNLOAD_URL: "https://pin-it-in-chromium-json.invalid" } });
const target = path.join(process.env.CARGO_TARGET_DIR ?? path.join(root, "target"), release ? "release" : "debug");

if (process.platform !== "darwin") {
  const app = path.join(build, "ngtr-browser");
  rmSync(app, { recursive: true, force: true });
  mkdirSync(app);
  const add = (from, name = path.basename(from)) => cpSync(from, path.join(app, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
  // What Chromium runs with: not what it is built with, nor `chrome-sandbox`, which only works when the administrator owns it.
  for (const name of readdirSync(chromium)) if (name === "locales" || (/\.(dll|so|so\.\d+|bin|pak|dat|json)$/.test(name) && name !== "archive.json")) add(path.join(chromium, name));
  if (windows) {
    add(path.join(chromium, "bootstrap.exe"), "ngtr-browser.exe");
    add(path.join(target, "ngtr_browser.dll"), "ngtr-browser.dll");
  } else for (const name of ["ngtr-browser", "ngtr-browser-helper"]) add(path.join(target, name));
  console.log(path.relative(process.cwd(), app));
  process.exit(0);
}

// Why the microphone is wanted, by language: macOS ends a program that listens without such words. They are the app's own, as macOS
// shows those of the app that started the engine (docs/product/desktop-core.md#fetching-the-engine).
const messages = path.join(root, "../../web/src/messages");
const why = readdirSync(messages, { withFileTypes: true }).filter((d) => d.isDirectory()).map(({ name }) => {
  const words = JSON.parse(readFileSync(path.join(messages, name, "desktop.json"), "utf8")).permissions?.microphone;
  if (!words) throw new Error(`desktop.permissions.microphone is missing in ${name}.`);
  return [name, words];
});
const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const list = (name, id, more = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>${name}</string><key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string><key>LSUIElement</key><string>1</string>${more}
</dict></plist>
`;
function bundle(at, name, id, program, more) {
  mkdirSync(path.join(at, "Contents/MacOS"), { recursive: true });
  cpSync(program, path.join(at, "Contents/MacOS", name));
  writeFileSync(path.join(at, "Contents/Info.plist"), list(name, id, more));
}
// Signed for this computer only: a package signs it again.
const sign = (what) => execFileSync("codesign", ["--sign", "-", "--force", what], { stdio: "ignore" });

const app = path.join(build, "ngtr-browser.app");
rmSync(app, { recursive: true, force: true });
bundle(app, "ngtr-browser", "com.neuralgtr.browser-engine", path.join(target, "ngtr-browser"), `
<key>CFBundleDevelopmentRegion</key><string>en</string><key>NSMicrophoneUsageDescription</key><string>${xml(Object.fromEntries(why).en)}</string>`);
for (const [locale, words] of why) {
  const at = path.join(app, "Contents/Resources", `${locale}.lproj`);
  mkdirSync(at, { recursive: true });
  writeFileSync(path.join(at, "InfoPlist.strings"), `"NSMicrophoneUsageDescription" = ${JSON.stringify(words)};\n`);
}
const frameworks = path.join(app, "Contents/Frameworks");
mkdirSync(frameworks);
execFileSync("cp", ["-cR", path.join(chromium, "Chromium Embedded Framework.framework"), frameworks]);
// From the inside out. It comes with its linker's signature only, which covers none of its resources.
const framework = path.join(frameworks, "Chromium Embedded Framework.framework");
for (const name of readdirSync(path.join(framework, "Libraries")).filter((n) => n.endsWith(".dylib"))) sign(path.join(framework, "Libraries", name));
sign(framework);
// Chromium looks for one for each kind of process, by these names.
for (const kind of ["", " (GPU)", " (Renderer)", " (Plugin)", " (Alerts)"]) {
  const name = `ngtr-browser Helper${kind}`;
  const at = path.join(frameworks, `${name}.app`);
  bundle(at, name, `com.neuralgtr.browser-engine.helper${kind.replace(/[ ()]/g, "").toLowerCase()}`, path.join(target, "ngtr-browser-helper"));
  sign(at);
}
sign(app);
execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
console.log(path.relative(process.cwd(), app));
