// Writes the pins of another build of CEF into chromium.json:
//   node scripts/chromium-pin.mjs 158.0.7+g8900448+chromium-158.0.8127.108
// It reads every archive once, over 1 GB in all, and keeps none. Those of the CEF project have to match the checksum in its list.
// A system whose file is ours keeps ours, which has to be published first, and with --ours every system gets ours, or with
// --ours=win32-arm64,darwin-x64 those too. With --cef all get the CEF project's, which is there sooner and plays no H.264. A beta is taken
// only with --beta, and chromium.json then says that it is one.
// docs/operations/chromium-updates.md has the whole way.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { SYSTEMS } from "./chromium-news.mjs";

const CEF = "https://cef-builds.spotifycdn.com/";
const OURS = "https://github.com/NeuralGTR/cef-builds/releases/download/";
const file = new URL("../chromium.json", import.meta.url);

async function get(address) {
  const reply = await fetch(address);
  if (!reply.ok) throw new Error(`${new URL(address).host} answered ${reply.status} for ${address.split("/").at(-1)}`);
  return reply;
}

/** The SHA-256 of what is at an address. `sha1` and `size` are what the CEF project's list says of it. */
async function hashed(address, { sha1, size } = {}) {
  const [strong, weak] = [createHash("sha256"), createHash("sha1")];
  let got = 0;
  for await (const part of (await get(address)).body) {
    strong.update(part);
    weak.update(part);
    got += part.length;
  }
  if (sha1 && (weak.digest("hex") !== sha1 || got !== size)) throw new Error(`${address.split("/").at(-1)} isn't what the CEF project's list says`);
  return strong.digest("hex");
}

const [release, ...options] = process.argv.slice(2);
const named = options.filter((o) => o.startsWith("--ours=")).flatMap((o) => o.slice(7).split(","));
const known = (o) => ["--cef", "--ours", "--beta"].includes(o) || o.startsWith("--ours=");
if (!/^[\d.]+\+g[0-9a-f]+\+chromium-[\d.]+$/.test(release ?? "") || !options.every(known) || !named.every((s) => Object.hasOwn(SYSTEMS, s)) || (options.includes("--cef") && options.some((o) => o.startsWith("--ours")))) {
  console.error("Which build? node scripts/chromium-pin.mjs <version, as the CEF project names it> [--cef | --ours | --ours=<system>,...] [--beta]");
  process.exit(2);
}
const text = readFileSync(file, "utf8");
const pinned = JSON.parse(text);
const list = await (await get(`${CEF}index.json`)).json();

const channel = options.includes("--beta") ? "beta" : "stable";
const lines = [];
for (const [system, { from }] of Object.entries(pinned.archives)) {
  // Also for ours, which are made of the same sources.
  const build = list[SYSTEMS[system]].versions.find((v) => v.cef_version === release && v.channel === channel)?.files.find((f) => f.type === "minimal");
  if (!build) throw new Error(`The CEF project has no ${channel} build ${release} for ${system}`);
  let pin;
  if (options.includes("--ours") || named.includes(system) || (from.startsWith(OURS) && !options.includes("--cef"))) {
    const name = `cef_binary_${release}_${SYSTEMS[system]}_minimal.tar.bz2`;
    const at = `${OURS}${encodeURIComponent(release)}/`;
    pin = { from: at, file: name, sha256: await hashed(at + encodeURIComponent(name)), h264: "system" };
  } else {
    pin = { from: CEF, file: build.name, sha256: await hashed(CEF + encodeURIComponent(build.name), build), h264: false };
  }
  console.log(`${system}: ${pin.sha256}`);
  lines.push(`    ${JSON.stringify(system)}: { ${Object.entries(pin).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(", ")} }`);
}
// What the cef crate builds with stays as it is written there: it goes by the crate, not by this.
const its = pinned.crate ? text.slice(text.indexOf(',\n  "crate": {'), text.lastIndexOf("\n}")) : "";
// Only when every one was right.
writeFileSync(file, `{\n  "$comment": ${JSON.stringify(pinned.$comment)},\n  "release": ${JSON.stringify(release)},\n${channel === "beta" ? '  "beta": true,\n' : ""}  "archives": {\n${lines.join(",\n")}\n  }${its}\n}\n`);
console.log("chromium.json has them. The cef crate in Cargo.toml has to be made for the same branch of CEF.");
