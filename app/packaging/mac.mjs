// The Mac app and its packages, one per processor: `node app/packaging/mac.mjs arm64 x64`. The .dmg is the download, the
// .zip is for updates. Signed with APPLE_SIGN_IDENTITY and notarized with an App Store Connect key
// (APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER); without them it is signed for this computer only, for trying it, or with the
// trial's own certificate (NGTR_TRIAL_IDENTITY, throwaway.mjs).
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, closeSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { listEngine, putEngine } from "./engine-files.mjs";
import { appleTeam } from "./engine-signed.mjs";
import { refuseUnlasting } from "./requirement.mjs";
import { app, arches, buildShared, desktop, here, ID, NAME, out, packageName, packages, PROGRAM, program, resources, run, TERMINAL_APP, version } from "./stage.mjs";

const identity = process.env.APPLE_SIGN_IDENTITY;
const trial = process.env.NGTR_TRIAL_IDENTITY;
if (identity && trial) throw new Error("A release isn't signed with a trial's certificate: APPLE_SIGN_IDENTITY and NGTR_TRIAL_IDENTITY are both set.");
// "Developer ID Application: Name (TEAMID)": the program is told its team, to know its own Node by.
const team = appleTeam(identity);
const { APPLE_API_KEY: key, APPLE_API_KEY_ID: keyId, APPLE_API_ISSUER: issuer, APPLE_KEYCHAIN_PROFILE: profile } = process.env;
const login = key && keyId && issuer ? ["--key", key, "--key-id", keyId, "--issuer", issuer] : profile ? ["--keychain-profile", profile] : null;

/** Why the app listens and why it wants to know the place, in the user's language: macOS shows it when it asks. English is for all others. */
const messages = path.join(app, "..", "web", "src", "messages");
function reasons(locale) {
  const [microphone, location] = ["desktop.permissions.microphone", "desktop.permissions.location"].map((name) => {
    const [file, ...key] = name.split(".");
    const text = key.reduce((at, k) => at?.[k], JSON.parse(readFileSync(path.join(messages, locale, `${file}.json`), "utf8")));
    if (!text) throw new Error(`${name} is missing in ${locale}.`);
    return text;
  });
  return { NSMicrophoneUsageDescription: microphone, NSLocationUsageDescription: location, NSLocationWhenInUseUsageDescription: location };
}

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries({
  CFBundleDevelopmentRegion: "en",
  CFBundleExecutable: PROGRAM,
  CFBundleIconFile: "icon",
  CFBundleIdentifier: ID,
  CFBundleInfoDictionaryVersion: "6.0",
  CFBundleName: NAME,
  CFBundlePackageType: "APPL",
  CFBundleShortVersionString: version,
  CFBundleVersion: version,
  LSApplicationCategoryType: "public.app-category.productivity",
  // The bundled Node's own.
  LSMinimumSystemVersion: "13.5",
  ...reasons("en"),
})
  .map(([k, v]) => `  <key>${k}</key>\n  <string>${v}</string>`)
  .join("\n")}
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>${ID}</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>neuralgtr</string>
      </array>
    </dict>
  </array>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <!-- Pages in a web view, such as a dev server on this computer. The app's own requests don't go through it. -->
    <key>NSAllowsArbitraryLoadsInWebContent</key>
    <true/>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
`;

/** A folder per language, with what macOS shows in it. */
function languages(resources) {
  for (const locale of readdirSync(messages, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    const dir = path.join(resources, `${locale}.lproj`);
    mkdirSync(dir);
    const lines = Object.entries(reasons(locale)).map(([k, v]) => `"${k}" = ${JSON.stringify(v)};\n`);
    writeFileSync(path.join(dir, "InfoPlist.strings"), lines.join(""));
  }
}

/** Whether a file is a program or a library, which macOS wants signed one by one. */
function isCode(file) {
  const start = Buffer.alloc(4);
  const fd = openSync(file, "r");
  try {
    readSync(fd, start, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  return ["cffaedfe", "cafebabe"].includes(start.toString("hex"));
}

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const f = path.join(dir, n);
    const s = lstatSync(f);
    return s.isDirectory() ? files(f) : s.isFile() ? [f] : [];
  });
}

function sign(file, ...more) {
  // Signed for this computer only, the hardened runtime would refuse the app's own libraries.
  const how = identity ? ["--sign", identity, "--timestamp", "--options", "runtime"] : ["--sign", trial || "-"];
  run("/usr/bin/codesign", ["--force", ...how, ...more, file]);
}

function notarize(file, staple = file) {
  if (!identity || !login) return;
  run("xcrun", ["notarytool", "submit", file, ...login, "--wait"]);
  run("xcrun", ["stapler", "staple", staple]);
}

buildShared();
mkdirSync(packages, { recursive: true });
for (const arch of arches(["arm64", "x64"])) {
  const dir = path.join(out, `mac-${arch}`);
  rmSync(dir, { recursive: true, force: true });
  const bundle = path.join(dir, `${NAME}.app`);
  const contents = path.join(bundle, "Contents");
  mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  await resources(arch, path.join(contents, "Resources"));
  await putEngine(path.join(contents, "Resources"), arch, trial);
  const engineFiles = listEngine(path.join(contents, "Resources"));
  copyFileSync(path.join(desktop, "assets", "icon.icns"), path.join(contents, "Resources", "icon.icns"));
  languages(path.join(contents, "Resources"));
  writeFileSync(path.join(contents, "Info.plist"), plist);

  // The program runs no other host than this one. Node's scripts aren't signed one by one, so they are listed.
  const list = execFileSync(process.execPath, [path.join(here, "host-files.mjs"), path.join(contents, "Resources"), "host", "web", "agent-host"], { encoding: "utf8" }).trim();
  copyFileSync(program(arch, { built: { NGTR_HOST_FILES: list, ...engineFiles, ...(team && { NGTR_APPLE_TEAM: team }) } }), path.join(contents, "MacOS", PROGRAM));

  // From the inside out: the app's own signature covers the others. The engine is signed, with rights of its own, and its files are listed.
  const engineIn = path.join(contents, "Resources", "browser") + path.sep;
  const terminal = path.join(contents, "Resources", "bin", TERMINAL_APP);
  const inside = files(path.join(contents, "Resources")).filter((f) => !f.startsWith(engineIn) && !f.startsWith(terminal + path.sep) && isCode(f));
  for (const f of inside) sign(f, ...(path.basename(f) === "node" && identity ? ["--entitlements", path.join(here, "entitlements.plist")] : []));
  sign(terminal);
  // It is started by itself, from a copy (desktop/src/code/terminal-service.ts), so it must be sound without the app around it.
  run("/usr/bin/codesign", ["--verify", "--strict", terminal]);
  sign(bundle, ...(identity ? ["--entitlements", path.join(here, "app-entitlements.plist")] : []));
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
  if (team) refuseUnlasting(bundle, team);

  const zip = path.join(packages, packageName(arch, "zip"));
  const pack = () => {
    rmSync(zip, { force: true });
    run("/usr/bin/ditto", ["-c", "-k", "--keepParent", bundle, zip]);
  };
  pack();
  if (identity && login) {
    notarize(zip, bundle);
    // Again, with the ticket in it.
    pack();
  }

  const dmg = path.join(packages, packageName(arch, "dmg"));
  const stage = path.join(dir, "dmg");
  mkdirSync(stage);
  run("/usr/bin/ditto", [bundle, path.join(stage, `${NAME}.app`)]);
  symlinkSync("/Applications", path.join(stage, "Applications"));
  run("/usr/bin/hdiutil", ["create", "-quiet", "-volname", NAME, "-srcfolder", stage, "-fs", "HFS+", "-format", "ULMO", "-ov", dmg]);
  rmSync(stage, { recursive: true, force: true });
  if (identity) run("/usr/bin/codesign", ["--sign", identity, "--timestamp", dmg]);
  notarize(dmg);
  console.log(`${bundle}\n${zip}\n${dmg}`);
}
