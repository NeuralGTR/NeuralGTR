// What keeps a browser engine without its signatures out of a release (docs/product/desktop-core.md#fetching-the-engine):
// `node --test app/packaging/engine.test.mjs`. It signs small programs for this computer only, and touches no keychain.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { zstdCompressSync } from "node:zlib";

import { appleTeam, problems, refuseUnsigned } from "./engine-signed.mjs";
import { engineMadeOf, enginePins, here } from "./stage.mjs";

const mac = process.platform === "darwin" ? {} : { skip: "macOS only" };
const TEAM = "ABCDE12345";
const folder = mkdtempSync(path.join(os.tmpdir(), "engine-test-"));
after(() => rmSync(folder, { recursive: true }));

const APP = "ngtr-browser.app/Contents";
const HELPER = `${APP}/Frameworks/ngtr-browser Helper.app/Contents/MacOS/ngtr-browser Helper`;
const RENDERER = `${APP}/Frameworks/ngtr-browser Helper (Renderer).app/Contents/MacOS/ngtr-browser Helper (Renderer)`;
const MAIN = `${APP}/MacOS/ngtr-browser`;
const LIBRARY = `${APP}/Frameworks/libthing.dylib`;
const plist = (inside) => `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>${inside}</dict></plist>`;

let count = 0;
/** An engine in small, signed from the inside out by nobody but with the hardened runtime. `soft`: a program without that. `may`: entitlements of a program. */
function engine({ soft, may = { [RENDERER]: ["cs.allow-jit"], [MAIN]: ["device.audio-input"] } } = {}) {
  const root = path.join(folder, `engine-${count++}`);
  const built = path.join(folder, "built");
  if (!existsSync(built)) execFileSync("/usr/bin/cc", ["-x", "c", "-", "-o", built], { input: "int main(void) { return 0; }" });
  if (!existsSync(`${built}.dylib`)) execFileSync("/usr/bin/cc", ["-dynamiclib", "-x", "c", "-", "-o", `${built}.dylib`], { input: "int thing(void) { return 0; }" });
  for (const file of [LIBRARY, HELPER, RENDERER, MAIN]) {
    const at = path.join(root, file);
    mkdirSync(path.dirname(at), { recursive: true });
    execFileSync("/bin/cp", [file === LIBRARY ? `${built}.dylib` : built, at]);
    if (file !== LIBRARY) writeFileSync(path.join(at, "../../Info.plist"), plist(`<key>CFBundleExecutable</key><string>${path.basename(at)}</string><key>CFBundleIdentifier</key><string>test.engine</string><key>CFBundlePackageType</key><string>APPL</string>`));
  }
  for (const file of [LIBRARY, HELPER, RENDERER, MAIN]) {
    const rights = path.join(folder, "rights.plist");
    writeFileSync(rights, plist((may[file] ?? []).map((n) => `<key>com.apple.security.${n}</key><true/>`).join("")));
    const at = path.join(root, file);
    execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", ...(file === soft ? [] : ["--options", "runtime"]), ...(may[file] ? ["--entitlements", rights] : []), file === LIBRARY ? at : path.join(at, "../../..")], { stdio: "ignore" });
  }
  return root;
}
/** What is wrong besides that nobody signed it. */
const besides = (root) => problems(root, TEAM).filter((p) => !p.endsWith(`isn't signed with team ${TEAM}'s Developer ID`));

test("a program that nobody signed is refused, each of them, and there is nothing else to say of a sound engine", mac, () => {
  const root = engine();
  assert.deepEqual(problems(root, TEAM).sort(), [LIBRARY, HELPER, RENDERER, MAIN].map((f) => `${f}: isn't signed with team ${TEAM}'s Developer ID`).sort());
});

test("any program without the hardened runtime is refused", mac, () => {
  for (const soft of [LIBRARY, HELPER, RENDERER, MAIN]) assert.deepEqual(besides(engine({ soft })), [`${soft}: lacks the hardened runtime`]);
});

test("an entitlement that isn't on the list for that program is refused", mac, () => {
  const has = (file, name) => `${file}: has the entitlement com.apple.security.${name}`;
  assert.deepEqual(besides(engine({ may: { [HELPER]: ["cs.allow-jit"] } })), [has(HELPER, "cs.allow-jit")]);
  // The microphone is the main program's alone.
  for (const helper of [HELPER, RENDERER]) assert.deepEqual(besides(engine({ may: { [helper]: ["device.audio-input"] } })), [has(helper, "device.audio-input")]);
  assert.deepEqual(besides(engine({ may: { [MAIN]: ["cs.allow-dyld-environment-variables"] } })), [has(MAIN, "cs.allow-dyld-environment-variables")]);
  assert.deepEqual(besides(engine({ may: { [RENDERER]: ["cs.allow-jit", "cs.disable-library-validation"] } })), [has(RENDERER, "cs.disable-library-validation")]);
});

test("what was changed after signing, and what macOS can't check one by one, is refused", mac, () => {
  const changed = engine();
  appendFileSync(path.join(changed, HELPER), "x");
  assert.ok(besides(changed).includes(`${HELPER}: its signature isn't sound`));
  const more = engine();
  const script = path.join(more, "run.sh");
  writeFileSync(script, "#!/bin/sh\n");
  chmodSync(script, 0o755);
  writeFileSync(path.join(more, "both"), Buffer.from("cafebabe00000002", "hex"));
  symlinkSync("/usr", path.join(more, "link"));
  assert.deepEqual(besides(more).sort(), ["both: is for several processors at once", "link: isn't a plain file", "run.sh: can be run and isn't a program that macOS checks"]);
  const empty = path.join(folder, "empty");
  mkdirSync(empty);
  assert.ok(problems(empty, TEAM).includes("There is no program in it"));
});

test("the finished archives are what is looked at, and nothing of that is left", mac, () => {
  const root = engine({ soft: HELPER });
  const near = path.join(folder, "near");
  mkdirSync(near);
  const archive = path.join(folder, "engine.tar.zst");
  writeFileSync(archive, zstdCompressSync(execFileSync("/usr/bin/tar", ["-cf", "-", "-C", root, "."], { maxBuffer: 1 << 26 })));
  assert.throws(() => refuseUnsigned([archive], TEAM, near), (e) => e.message.includes(`${HELPER}: lacks the hardened runtime`) && e.message.includes(`${MAIN}: isn't signed`));
  assert.deepEqual(readdirSync(near), []);
});

test("the signer is a team's certificate by its full name", () => {
  assert.equal(appleTeam(`Developer ID Application: Someone (${TEAM})`), TEAM);
  assert.equal(appleTeam(""), undefined);
  for (const wrong of ["-", "Someone"]) assert.throws(() => appleTeam(wrong), /full name/);
});

// Linux signs no programs: there a release is what its pins say.
test("a release isn't even built without a signer", { skip: process.platform === "linux" }, () => {
  const env = { ...process.env };
  delete env.APPLE_SIGN_IDENTITY;
  const run = (args, more) => spawnSync(process.execPath, [path.join(here, "engine.mjs"), ...args], { env: { ...env, ...more }, encoding: "utf8", timeout: 20_000 });
  const none = run([]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, process.platform === "darwin" ? /There is no signing identity: APPLE_SIGN_IDENTITY isn't set/ : /Nothing signs the engine on Windows yet/);
  assert.match(none.stderr, /run it with --trial/);
  assert.match(run([], { APPLE_SIGN_IDENTITY: "-" }).stderr, /full name/);
  assert.match(run(["--release"]).stderr, /only --trial/);
});

test("a package takes the pins of a release of these sources by this signer, and no others", () => {
  const file = path.join(folder, "pins.json");
  const [pins, madeOf] = [{ trial: false, program: "x", parts: [] }, engineMadeOf()];
  const take = (all) => (writeFileSync(file, JSON.stringify(all)), enginePins(file));
  assert.equal(take({ pins, madeOf }), JSON.stringify(pins));
  assert.throws(() => take({ pins: { ...pins, trial: true }, madeOf }), /trial build/);
  assert.throws(() => take({ pins: { program: "x", parts: [] }, madeOf }), /trial build/);
  assert.throws(() => take({ pins, madeOf: { ...madeOf, signer: "0" } }), /signed by another/);
  assert.throws(() => take({ pins, madeOf: { ...madeOf, sources: "0" } }), /another version/);
  assert.throws(() => take({ pins }), /another version/);
  assert.throws(() => enginePins(path.join(folder, "none.json")), /isn't there/);
});
