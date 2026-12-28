// The browser engine in a package (docs/product/desktop-core.md#the-engine-in-the-package). `putEngine` builds it and lays it out as the
// app looks for it (crates/ngtr-fetch/src/packed.rs); on a Mac it signs it too. `listEngine` writes down what each of its files is, after
// the last of them was signed, and gives what the program is then built with. engine.mjs packs the same files for fetching.
import { createHash } from "node:crypto";
import { constants, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { appleTeam, mayCompile, problems } from "./engine-signed.mjs";
import { handedOver, takePart } from "./engine-part.mjs";
import { app, here, run } from "./stage.mjs";

const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const browser = path.join(app, "browser");
/** The engine's folder, or its app on a Mac. */
export const TOP = mac ? "ngtr-browser.app" : "ngtr-browser";
export const FRAMEWORK = `${TOP}/Contents/Frameworks/Chromium Embedded Framework.framework`;
const LIST = "files.txt";
const STARTER = "ngtr-engine-starter";

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const listOf = (all) => all.map((f) => `${hash(f.body)} ${f.body.length} ${f.runs ? "x" : "-"} ${f.path}\n`).join("");

export function files(root, below = "") {
  return readdirSync(path.join(root, below)).flatMap((name) => {
    const file = path.join(below, name);
    const is = lstatSync(path.join(root, file));
    if (is.isDirectory()) return files(root, file);
    // A link could be to anywhere, and the app takes none.
    if (!is.isFile()) throw new Error(`${file} isn't a plain file.`);
    return [{ path: file.split(path.sep).join("/"), at: path.join(root, file), runs: windows ? file.endsWith(".exe") : (is.mode & 0o100) !== 0 }];
  });
}

export const pinned = () => Object.keys(JSON.parse(readFileSync(path.join(browser, "chromium.json"), "utf8")).archives);

/** An error when the package for this processor couldn't get its engine: none is made without. */
export function mustHave(arch, system = process.platform) {
  const key = `${system}-${arch}`;
  if (!pinned().includes(key)) throw new Error(`There is no Chromium for ${key} in chromium.json, and its package can't do without.`);
  if (arch !== process.arch && !handedOver()) throw new Error(`The engine for ${key} is built on that kind of computer only: hand it over (engine-part.mjs).`);
}

/** Puts the engine into `folder` with its licenses, unsigned: the one that another machine built for this run, or one built here. */
export async function layEngine(folder, arch = process.arch) {
  if (handedOver()) return takePart(arch, folder);
  run(process.execPath, [path.join(browser, "scripts", "build.mjs"), "--release"]);
  mkdirSync(path.join(folder, "licenses"), { recursive: true });
  cpSync(path.join(browser, "build", TOP), path.join(folder, TOP), { recursive: true, mode: constants.COPYFILE_FICLONE });
  for (const name of ["LICENSE.txt", "CREDITS.html"]) cpSync(path.join(browser, "build", "chromium", name), path.join(folder, "licenses", `chromium-${name}`));
  if (process.platform !== "linux") return;
  // What starts it from inside a Flatpak. It is in every package, as they all put the same engine into /opt (linux/engine-root.sh).
  run("cargo", ["build", "--release", "--locked", "-p", "ngtr-engine", "--bin", STARTER], { cwd: app });
  const target = process.env.CARGO_TARGET_DIR ? path.resolve(app, process.env.CARGO_TARGET_DIR) : path.join(app, "target");
  cpSync(path.join(target, "release", STARTER), path.join(folder, TOP, STARTER));
}

/** Signs a Mac's engine in `folder`, from the inside out. `framework`: Chromium's part too, unless it is signed already. */
export function signEngine(folder, { identity = process.env.APPLE_SIGN_IDENTITY, trial = "-", framework = true } = {}) {
  // The hardened runtime wants every library signed by the same team, which it is with an identity.
  const how = identity ? ["--sign", identity, "--timestamp", "--options", "runtime"] : ["--sign", trial];
  const sign = (file, ...more) => run("/usr/bin/codesign", ["--force", ...how, ...more, file], { stdio: "ignore" });
  const chromium = path.join(folder, FRAMEWORK);
  if (framework) {
    // It comes with its linker's signature only, which covers none of its resources.
    for (const name of readdirSync(path.join(chromium, "Libraries")).filter((n) => n.endsWith(".dylib"))) sign(path.join(chromium, "Libraries", name));
    sign(chromium);
  }
  const helpers = path.dirname(chromium);
  // Pages' scripts are compiled while they run.
  const jit = identity ? ["--entitlements", path.join(here, "entitlements.plist")] : [];
  for (const name of readdirSync(helpers).filter((n) => n.endsWith(".app"))) sign(path.join(helpers, name), ...(mayCompile(name) ? jit : []));
  // Under the hardened runtime macOS asks for the microphone only for a program with this. It is the main one that opens it.
  sign(path.join(folder, TOP), ...(identity ? ["--entitlements", path.join(here, "engine-entitlements.plist")] : []));
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", path.join(folder, TOP)]);
}

/**
 * Puts the engine into `resources`/browser. On Windows its programs and libraries are then signed like the app, with the same
 * certificate, before `listEngine`. `trial`: a Mac's own certificate for trials.
 */
export async function putEngine(resources, arch, trial) {
  mustHave(arch);
  const folder = path.join(resources, "browser");
  rmSync(folder, { recursive: true, force: true });
  await layEngine(folder, arch);
  if (mac) signEngine(folder, { trial: trial || "-" });
}

/** Lists the engine's files as they are now, and gives what the program is built with: `program(arch, { built: listEngine(resources) })`. */
export function listEngine(resources) {
  const folder = path.join(resources, "browser");
  rmSync(path.join(folder, LIST), { force: true });
  const team = mac && appleTeam(process.env.APPLE_SIGN_IDENTITY);
  // Without the hardened runtime in each of its programs, the lock that keeps the engine to the proxy can be got around.
  const wrong = team ? problems(folder, team) : [];
  if (wrong.length) throw new Error(`The engine isn't fit for a release:\n${wrong.map((w) => `  ${w}\n`).join("")}`);
  const all = files(folder).sort((a, b) => (a.path < b.path ? -1 : 1));
  const list = listOf(all.map((f) => ({ ...f, body: readFileSync(f.at) })));
  writeFileSync(path.join(folder, LIST), list);
  return { NGTR_ENGINE_FILES: hash(list) };
}
