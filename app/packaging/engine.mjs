// The browser engine as the app fetches it (docs/product/desktop-core.md#fetching-the-engine): `node app/packaging/engine.mjs`, on each
// system for its own processor. It makes two archives, Chromium and our own small part, and the pins that the app is built with:
// build/engine/pins-<system>-<processor>.json. Serve the archives below NGTR_ENGINE_FROM.
//
// On macOS it needs APPLE_SIGN_IDENTITY, and gives no pins unless every program in the finished archives is signed as it has to be
// (engine-signed.mjs). With --trial it makes an unsigned one instead, for this computer only: in build/engine-trial/, with "trial" in
// its names and its pins, which no package takes.
//
// Chromium's archive is made once for each Chromium in chromium.json and used again while it lies there, so that a new engine
// doesn't have everybody fetch Chromium again. Keep it, with its .json.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { constants as zlib, zstdCompressSync } from "node:zlib";

import { files, FRAMEWORK, hash, layEngine, listOf, signEngine } from "./engine-files.mjs";
import { appleTeam, refuseUnsigned, unpack } from "./engine-signed.mjs";
import { app, engineMadeOf, out } from "./stage.mjs";

const system = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
const target = `${system}-${process.arch === "arm64" ? "aarch64" : "x86_64"}`;
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const browser = path.join(app, "browser");
const { release, archives } = JSON.parse(readFileSync(path.join(browser, "chromium.json"), "utf8"));
/** The archive it comes from: two of the same version can differ, as ours and the CEF project's do. */
const source = archives[`${process.platform}-${process.arch}`].sha256;
const trial = process.argv.includes("--trial");
for (const a of process.argv.slice(2)) if (a !== "--trial") throw new Error(`There is no ${a} here, only --trial.`);
// Whatever is set, a trial build is nobody's.
if (trial) delete process.env.APPLE_SIGN_IDENTITY;
const identity = process.env.APPLE_SIGN_IDENTITY;
const team = appleTeam(identity);
const instead = "To try the engine on this computer, run it with --trial. No package takes that one.";
if (mac && !trial && !team) throw new Error(`There is no signing identity: APPLE_SIGN_IDENTITY isn't set. Without it nothing in the engine has the hardened runtime, and the lock that keeps it to the proxy can be got around. ${instead}`);
if (windows && !trial) throw new Error(`Nothing signs the engine on Windows yet. ${instead}`);
const folder = path.join(out, trial ? "engine-trial" : "engine");
const PROGRAM = mac ? "ngtr-browser.app/Contents/MacOS/ngtr-browser" : `ngtr-browser/ngtr-browser${windows ? ".exe" : ""}`;
/** What isn't Chromium's as it comes. On Windows our program is its starter, which carries our name. */
const OURS = windows ? ["ngtr-browser/ngtr-browser.exe", "ngtr-browser/ngtr-browser.dll"] : ["ngtr-browser/ngtr-browser", "ngtr-browser/ngtr-browser-helper"];
const isChromium = (file) => (mac ? file.startsWith(`${FRAMEWORK}/`) : !OURS.includes(file)) || file.startsWith("licenses/");

/** One file of a tar archive, in the plain old format, with nothing of this computer in it. */
function entry(name, body, runs) {
  const head = Buffer.alloc(512);
  let [before, last] = ["", name];
  if (last.length > 100) {
    const cut = name.indexOf("/", name.length - 101);
    [before, last] = [name.slice(0, cut), name.slice(cut + 1)];
    if (cut < 1 || before.length > 155) throw new Error(`${name} is too long.`);
  }
  const number = (n, at, long) => head.write(n.toString(8).padStart(long - 1, "0"), at);
  head.write(last, 0);
  number(runs ? 0o755 : 0o644, 100, 8);
  number(0, 108, 8);
  number(0, 116, 8);
  number(body.length, 124, 12);
  number(0, 136, 12);
  head.write("        0", 148);
  head.write("ustar\u000000", 257);
  head.write(before, 345);
  number(head.reduce((a, b) => a + b, 0), 148, 7);
  head[154] = 0;
  return [head, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
}

/** Makes a part's archive and gives its pin. Its first file is the list of the others: hash, size, whether it runs, path. */
function pack(name, version, all) {
  const read = all.sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => ({ ...f, body: readFileSync(f.at) }));
  const list = Buffer.from(listOf(read));
  const tar = Buffer.concat([...entry("files.txt", list, false), ...read.flatMap((f) => entry(f.path, f.body, f.runs)), Buffer.alloc(1024)]);
  const packed = zstdCompressSync(tar, { params: { [zlib.ZSTD_c_compressionLevel]: 19 }, pledgedSrcSize: tar.length });
  const sha256 = hash(packed);
  const file = `${name}-${version}-${trial ? "trial-" : ""}${target}-${sha256.slice(0, 12)}.tar.zst`;
  writeFileSync(path.join(folder, file), packed);
  const unpacked = list.length + read.reduce((sum, f) => sum + f.body.length, 0);
  return { name, version, file, size: packed.length, sha256, unpacked, list: hash(list) };
}

const madeOf = engineMadeOf();
mkdirSync(folder, { recursive: true });
const stage = mkdtempSync(path.join(folder, "stage-"));
await layEngine(stage);

const chromiumFile = path.join(folder, `chromium-${target}.json`);
const version = release.replaceAll("+", "-");
const { signer } = madeOf;
let chromium = existsSync(chromiumFile) ? JSON.parse(readFileSync(chromiumFile, "utf8")) : null;
// Under the hardened runtime a framework of another signer isn't loaded.
if (chromium && (chromium.version !== version || chromium.source !== source || chromium.signer !== signer || hash(readFileSync(path.join(folder, chromium.file))) !== chromium.sha256)) chromium = null;

if (mac) {
  if (chromium) {
    // The app's signature covers the framework's, so it has to be the one that people have.
    const [framework, kept] = [path.join(stage, FRAMEWORK), path.join(stage, "kept")];
    unpack([path.join(folder, chromium.file)], kept);
    rmSync(framework, { recursive: true });
    renameSync(path.join(kept, FRAMEWORK), framework);
    rmSync(kept, { recursive: true });
  }
  signEngine(stage, { framework: !chromium });
}

const all = files(stage);
chromium ??= { ...pack("chromium", version, all.filter((f) => isChromium(f.path))), source, signer };
const ours = /\nversion = "([^"]+)"/.exec(readFileSync(path.join(browser, "Cargo.toml"), "utf8").replaceAll("\r\n", "\n"))[1];
const engine = pack("engine", ours, all.filter((f) => !isChromium(f.path)));
rmSync(stage, { recursive: true });
if (engineMadeOf().sources !== madeOf.sources) throw new Error("The engine's sources changed while it was built. Run it again.");
if (mac && !trial) refuseUnsigned([chromium, engine].map((p) => path.join(folder, p.file)), team, folder);
writeFileSync(chromiumFile, JSON.stringify(chromium, null, 2) + "\n");
const pins = path.join(folder, `pins-${target}.json`);
writeFileSync(pins, JSON.stringify({ pins: { trial, program: PROGRAM, parts: [chromium, engine] }, madeOf }, null, 2) + "\n");
for (const p of [chromium, engine]) console.log(`${p.file}: ${(p.size / 1e6).toFixed(1)} MB, ${(p.unpacked / 1e6).toFixed(1)} MB unpacked`);
console.log(pins);
if (trial) console.log("This is a TRIAL build: signed by nobody, for this computer only. No package takes it.");
