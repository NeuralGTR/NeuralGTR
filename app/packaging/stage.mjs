// The parts every package of the native app has (docs/product/desktop-core.md#packages): the program, built without
// anything that lets another program use its window, and `resources/`: our own Node, the TypeScript host, the web app, the
// agent's host and the helpers. mac.mjs, windows.mjs and linux.mjs put them where each system wants them.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pinnedArchive } from "../../desktop/scripts/pinned-archive.mjs";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const app = path.resolve(here, "..");
export const desktop = path.resolve(app, "..", "desktop");
/** Everything made here, and nothing else, is below it. */
export const out = path.join(here, "build");
export const packages = path.join(out, "packages");

/** The name people see: the Mac app's file, the installer and its folder, the menus. */
export const NAME = "NeuralGTR";
/** The program and the Linux packages, the id, and the folder of the user's data with the keychain's entry. An update goes by all of them
 * (docs/product/desktop-core.md#its-name, names.test.mjs). The id is 0.7.0's on macOS and Windows. */
export const PROGRAM = "neuralgtr-desktop";
export const ID = process.platform === "linux" ? "com.neuralgtr.NeuralGTR" : "com.neuralgtr.native";
export const OWN = "NeuralGTR Desktop";
/** What the program and the Linux packages were called in 0.7.0. */
export const PROGRAM_BEFORE = "neuralgtr-native";
export const ABOUT = "A free AI workspace for local models, with a coding agent.";
const cargo = readFileSync(path.join(app, "Cargo.toml"), "utf8");
export const version = process.env.NGTR_APP_VERSION || /\[workspace\.package\]\nversion = "([^"]+)"/.exec(cargo.replaceAll("\r\n", "\n"))[1];

const windows = process.platform === "win32";
// From Git Bash, `tar` would be Git's, which reads neither zips nor `D:`. Also for the scripts in desktop/ that are run from here.
if (windows) process.env.PATH = `${path.join(process.env.SystemRoot, "System32")};${process.env.PATH}`;
const exe = (name) => (windows ? `${name}.exe` : name);
const TARGETS = {
  darwin: { x64: "x86_64-apple-darwin", arm64: "aarch64-apple-darwin" },
  linux: { x64: "x86_64-unknown-linux-gnu", arm64: "aarch64-unknown-linux-gnu" },
  win32: { x64: "x86_64-pc-windows-msvc", arm64: "aarch64-pc-windows-msvc" },
}[process.platform];

export const run = (program, args, o = {}) => execFileSync(program, args, { stdio: "inherit", ...o });

/** A package's name, `NeuralGTR-0.1.0-macos-aarch64.zip`: system and processor as the app names them (ngtr-update). */
export function packageName(arch, ending) {
  const system = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
  return `NeuralGTR-${version}-${system}-${arch === "arm64" ? "aarch64" : "x86_64"}.${ending}`;
}

/** The processors asked for on the command line, else this one. */
export function arches(all = Object.keys(TARGETS)) {
  const asked = process.argv.slice(2);
  for (const a of asked) if (!all.includes(a)) throw new Error(`No ${process.platform} package for ${a} here; there are ${all.join(" and ")}.`);
  return asked.length ? asked : [process.arch];
}

export async function pinned(tool, key) {
  const pin = JSON.parse(readFileSync(path.join(here, "pins.json"), "utf8"))[tool];
  const entry = pin.archives[key];
  if (!entry) throw new Error(`No ${tool} is pinned for ${key}.`);
  return pinnedArchive(pin.from + entry.file, entry);
}

/** Node itself, without npm and the rest of its archive. */
async function node(arch, to) {
  const file = await pinned("node", `${process.platform}-${arch}`);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "ngtr-node-"));
  try {
    run("tar", ["-xf", file, "-C", tmp]);
    const dir = path.join(tmp, readdirSync(tmp)[0]);
    copyFileSync(windows ? path.join(dir, "node.exe") : path.join(dir, "bin", "node"), path.join(to, exe("node")));
    copyFileSync(path.join(dir, "LICENSE"), path.join(to, "node-LICENSE.txt"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** What is the same for every system and processor. With NGTR_SHARED_BUILT=1 it is there already (CI makes it once). */
export function buildShared() {
  if (process.env.NGTR_SHARED_BUILT === "1") return;
  // From there, as the bundler looks up what stands in for a module (zod) from where it was started.
  for (const s of ["build-main", "build-agent", "build-cli", "build-web"]) run(process.execPath, [path.join(desktop, "scripts", `${s}.mjs`)], { cwd: desktop });
}

/** The Rust helpers and the bundled tools, by the scripts in desktop/. */
function buildHelpers(arch) {
  const scripts = ["build-terminal", "build-input", "fetch-llama", "fetch-ripgrep", ...(windows ? ["build-sandbox"] : [])];
  for (const s of scripts) run(process.execPath, [path.join(desktop, "scripts", `${s}.mjs`), arch]);
}

/** The terminal service on macOS, in the package's `bin`. */
export const TERMINAL_APP = "NeuralGTR Terminal.app";

/** Lays out `to` as the `resources` folder that `ngtr-package` reads. */
export async function resources(arch, to) {
  buildHelpers(arch);
  rmSync(to, { recursive: true, force: true });
  const bin = path.join(to, "bin");
  const host = path.join(to, "host");
  for (const d of [bin, host]) mkdirSync(d, { recursive: true });
  await node(arch, bin);
  // On macOS the terminal service is an app of its own (desktop/scripts/build-terminal.mjs).
  const mac = process.platform === "darwin";
  if (mac) cpSync(path.join(desktop, "build", "bin", arch, TERMINAL_APP), path.join(bin, TERMINAL_APP), { recursive: true });
  const helpers = [...(mac ? [] : ["ngtr-terminal"]), "ngtr-input", "rg", ...(windows ? ["ngtr-sandbox"] : [])].map(exe);
  for (const f of [...helpers, "rg-LICENSE.txt"]) copyFileSync(path.join(desktop, "build", "bin", arch, f), path.join(bin, f));
  cpSync(path.join(desktop, "build", "llama", arch), path.join(to, "llama"), { recursive: true });
  for (const d of ["web", "agent-host", "cli"]) cpSync(path.join(desktop, "build", d), path.join(to, d), { recursive: true });
  // The host and the programs it starts from beside it.
  const dist = path.join(desktop, "dist");
  for (const f of readdirSync(dist).filter((f) => /^app-host(-child|-chats)?\.c?js$|^app-host-mermaid\.txt$/.test(f))) copyFileSync(path.join(dist, f), path.join(host, f));
  writeFileSync(path.join(host, "package.json"), '{ "type": "module" }\n');
  // None for the host: the app updates itself (crates/ngtr-update).
  const accountServer = process.env.NEURALGTR_ACCOUNT_SERVER?.trim() || null;
  writeFileSync(path.join(host, "build-info.json"), JSON.stringify({ updateFeed: null, accountServer }, null, 2) + "\n");
  copyFileSync(path.join(app, "..", "LICENSE"), path.join(to, "LICENSE.txt"));
  if (!windows) for (const f of ["node", ...helpers]) chmodSync(path.join(bin, f), 0o755);
  for (const f of ["bin/" + exe("node"), "llama/" + exe("llama-server"), "host/app-host.js", "host/app-host-child.cjs", "host/app-host-chats.cjs", "host/app-host-mermaid.txt", "web/server.js", "agent-host/host.cjs", "cli/ngtr.cjs"]) {
    if (!existsSync(path.join(to, f))) throw new Error(`The package has no ${f}.`);
  }
}

/** What the browser engine is made of now, with how it is packed, and who signs it, both as hashes. */
export function engineMadeOf() {
  const sources = createHash("sha256");
  const src = readdirSync(path.join(app, "browser", "src"), { recursive: true }).map((f) => `browser/src/${f.replaceAll("\\", "/")}`).sort();
  const more = ["Cargo.toml", "Cargo.lock", "build.rs", "chromium.json", "scripts/build.mjs"].map((f) => `browser/${f}`);
  // On Linux the starter beside it.
  if (process.platform === "linux") more.push("Cargo.lock", ...["lib.rs", "starter.rs", "bin/ngtr-engine-starter.rs"].map((f) => `crates/ngtr-engine/src/${f}`));
  for (const file of [...more, "packaging/engine.mjs", "packaging/engine-files.mjs", "packaging/engine-signed.mjs", "packaging/entitlements.plist", "packaging/engine-entitlements.plist", ...src]) {
    if (statSync(path.join(app, file)).isFile()) sources.update(`${file}\0`).update(readFileSync(path.join(app, file))).update("\0");
  }
  return { sources: sources.digest("hex"), signer: createHash("sha256").update(process.env.APPLE_SIGN_IDENTITY ?? "").digest("hex") };
}

/** What the app is built with about its browser engine, on one line: what engine.mjs wrote into `file`, if it is a release of this engine. */
export function enginePins(file) {
  if (!existsSync(file)) throw new Error(`NGTR_ENGINE_FROM is set, and ${file} isn't there. Run engine.mjs first, without --trial.`);
  const { pins, madeOf } = JSON.parse(readFileSync(file, "utf8"));
  if (pins?.trial !== false) throw new Error(`${file} is of a trial build of the engine, which isn't for a package. Run engine.mjs without --trial.`);
  const now = engineMadeOf();
  if (madeOf?.sources !== now.sources || madeOf.signer !== now.signer) throw new Error(`${file} is of another version of the engine, or was signed by another. Run engine.mjs again.`);
  return JSON.stringify(pins);
}

/** Builds the program, by its full path. `link`: more for the linker. `plain`: without web pages and sound. `built`: more that is fixed in it. */
export function program(arch, { link = [], plain = false, built = {} } = {}) {
  // With it a program could press an approval's buttons (docs/product/desktop-core.md#the-window).
  const tree = execFileSync("cargo", ["tree", "--locked", "-p", "ngtr-native", "-e", "normal"], { cwd: app, encoding: "utf8" });
  if (tree.includes("everglass-agent")) throw new Error("Everglass's agent part is in the app. It must not be shipped.");
  // Half of the two would be an app that never updates, found out only later.
  if (!process.env.NGTR_UPDATE_FEED !== !process.env.NGTR_UPDATE_KEYS) throw new Error("Set both NGTR_UPDATE_FEED and NGTR_UPDATE_KEYS, or neither.");
  // Copies are counted by our server (docs/product/analytics.md#app-installs): released ones only, which update themselves over https.
  if (process.env.NGTR_COUNT_FEED && ![process.env.NGTR_COUNT_FEED, process.env.NGTR_UPDATE_FEED].every((u) => u?.startsWith("https://"))) throw new Error("NGTR_COUNT_FEED is for a release: it and NGTR_UPDATE_FEED must be https addresses.");
  const env = { ...process.env, NGTR_APP_VERSION: version };
  // Only what a package's script says may be in it.
  for (const name of ["NGTR_HOST_FILES", "NGTR_APPLE_TEAM", "NGTR_ENGINE_FILES"]) delete env[name];
  Object.assign(env, built);
  // The browser engine that the app may fetch, as engine.mjs packed it. The address has no default.
  delete env.NGTR_ENGINE_PINS;
  if (env.NGTR_ENGINE_FROM) {
    if (!env.NGTR_ENGINE_FROM.startsWith("https://")) throw new Error("NGTR_ENGINE_FROM must be an https address.");
    const system = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
    env.NGTR_ENGINE_PINS = enginePins(path.join(out, "engine", `pins-${system}-${arch === "arm64" ? "aarch64" : "x86_64"}.json`));
  } else delete env.NGTR_ENGINE_FROM;
  for (const name of ["NGTR_UPDATE_FEED", "NGTR_UPDATE_KEYS", "NGTR_COUNT_FEED"]) if (!env[name]) delete env[name];
  const flags = link.flatMap((a) => ["-C", `link-arg=${a}`]);
  run("cargo", ["rustc", "--release", "--locked", "--target", TARGETS[arch], "-p", "ngtr-native", "--bin", PROGRAM, ...(plain ? ["--no-default-features", "--features", "location"] : []), "--", ...flags], { cwd: app, env });
  const target = process.env.CARGO_TARGET_DIR ? path.resolve(app, process.env.CARGO_TARGET_DIR) : path.join(app, "target");
  console.log(`updates: ${env.NGTR_UPDATE_FEED ?? "off"}, counted: ${env.NGTR_COUNT_FEED ?? "no"}, browser engine: ${env.NGTR_ENGINE_FROM ?? "none"}`);
  return path.join(target, TARGETS[arch], "release", exe(PROGRAM));
}
