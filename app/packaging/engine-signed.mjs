// Whether a finished browser engine is signed as a release has to be on macOS (docs/product/desktop-core.md#fetching-the-engine).
// The lock that keeps the engine to the proxy holds only with the hardened runtime in each of its programs: without it another
// library can be loaded into one. So the files themselves are looked at, not the settings they were signed with.
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync } from "node:fs";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";

const BUNDLE = "ngtr-browser.app";
const JIT = "com.apple.security.cs.allow-jit";
const MICROPHONE = "com.apple.security.device.audio-input";
const MAIN = path.join(BUNDLE, "Contents", "MacOS", "ngtr-browser");
/** Those that compile pages' scripts while they run. Besides them only the main program has an entitlement, for the microphone. */
export const mayCompile = (name) => /^ngtr-browser Helper \((GPU|Renderer|Plugin)\)(\.app)?$/.test(name);

/** The team's id at the end of "Developer ID Application: Name (TEAMID)", or nothing without an identity. */
export function appleTeam(identity) {
  if (!identity) return undefined;
  const team = /\(([A-Z0-9]{10})\)$/.exec(identity)?.[1];
  if (!team) throw new Error("APPLE_SIGN_IDENTITY must be the certificate's full name, with the team's id at its end.");
  return team;
}

function start(file) {
  const bytes = Buffer.alloc(4);
  const fd = openSync(file, "r");
  try {
    readSync(fd, bytes, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  return bytes.toString("hex");
}

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return lstatSync(file).isDirectory() ? files(file) : [file];
  });
}

function codesign(...args) {
  const { status, stdout, stderr, error } = spawnSync("/usr/bin/codesign", args, { encoding: "utf8" });
  if (error) throw error;
  return { ok: status === 0, stdout, stderr };
}

/** The entitlements' names; one that isn't simply `true` comes with its value, so that it is on no list. */
function entitlements(file) {
  const { ok, stdout } = codesign("-d", "--entitlements", "-", "--xml", file);
  if (!ok) return ["that can't be read"];
  if (!stdout.trim()) return [];
  const all = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], { input: stdout.replaceAll("\0", ""), encoding: "utf8" }));
  return Object.entries(all).map(([name, value]) => (value === true ? name : `${name}=${JSON.stringify(value)}`));
}

/** What is wrong with the engine in `root`, a line for each. None: every program in it is `team`'s, has the hardened runtime and
 *  no entitlement that isn't on the list, and nothing was changed since it was signed. */
export function problems(root, team) {
  const wrong = [];
  // By Apple's chain, with a Developer ID certificate, of this team.
  const ours = `anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${team}"`;
  let programs = 0;
  for (const file of files(root)) {
    const name = path.relative(root, file);
    if (!lstatSync(file).isFile()) {
      wrong.push(`${name}: isn't a plain file`);
      continue;
    }
    const magic = start(file);
    if (["cafebabe", "cafebabf"].includes(magic)) {
      // Each half is signed for itself, and codesign shows one of them.
      wrong.push(`${name}: is for several processors at once`);
      continue;
    }
    if (magic !== "cffaedfe") {
      if (lstatSync(file).mode & 0o111) wrong.push(`${name}: can be run and isn't a program that macOS checks`);
      continue;
    }
    programs++;
    if (!codesign("--verify", "--strict", file).ok) wrong.push(`${name}: its signature isn't sound`);
    if (!codesign("--verify", `-R=${ours}`, file).ok) wrong.push(`${name}: isn't signed with team ${team}'s Developer ID`);
    const flags = /^CodeDirectory .*flags=0x[0-9a-f]+\(([^)]*)\)/m.exec(codesign("-d", "--verbose", file).stderr)?.[1].split(",") ?? [];
    if (!flags.includes("runtime")) wrong.push(`${name}: lacks the hardened runtime`);
    const allowed = name === MAIN ? [MICROPHONE] : mayCompile(path.basename(file)) ? [JIT] : [];
    for (const one of entitlements(file)) if (!allowed.includes(one)) wrong.push(`${name}: has the entitlement ${one}`);
  }
  if (!programs) wrong.push("There is no program in it");
  if (!codesign("--verify", "--deep", "--strict", path.join(root, BUNDLE)).ok) wrong.push(`${BUNDLE}: not all of it is as it was signed`);
  return wrong;
}

/** Unpacks finished archives, as `engine.mjs` packs them, into `to`. */
export function unpack(archives, to) {
  mkdirSync(to, { recursive: true });
  for (const file of archives) execFileSync("/usr/bin/tar", ["-xpf", "-", "-C", to], { input: zstdDecompressSync(readFileSync(file)), stdio: ["pipe", "inherit", "inherit"] });
}

/** Throws unless what people would download is signed as above. `near`: where there is room to unpack it. */
export function refuseUnsigned(archives, team, near) {
  const folder = mkdtempSync(path.join(near, "check-"));
  try {
    unpack(archives, folder);
    const wrong = problems(folder, team);
    if (wrong.length) throw new Error(`The engine isn't fit for a release:\n${wrong.map((w) => `  ${w}\n`).join("")}`);
  } finally {
    rmSync(folder, { recursive: true });
  }
}
