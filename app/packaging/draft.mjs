// What a release is made of (docs/product/desktop-core.md#in-a-release), for .github/workflows/release.yml:
//   node app/packaging/draft.mjs ready                                     everything a release needs is set, else it lists what isn't
//   node app/packaging/draft.mjs gather <artifacts> <release> <version> <address>
// `gather` puts every package and ngtr into the release's folder, signs the .rpm files, the Linux repositories and the update answer, and writes SHA256SUMS.txt.
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { packAur } from "./aur.mjs";

/** The name the website looks for (web/src/lib/changelog/native-feed.ts), and the address it answers at. */
const ANSWER = "NeuralGTR-latest.json";
/** The same in the words of 0.7.0, which asks at another address. Every release has it, or a copy of that version would never update. */
const BEFORE = "NeuralGTR-Native-latest.json";
const FEED = "/updates/app/latest.json";
/** Every package a release has, and the Arch package's recipe besides. */
const PACKAGES = { macos: ["dmg", "zip"], windows: ["exe"], linux: ["deb", "rpm", "AppImage", "tar.xz", "flatpak", "snap"] };
const PROCESSORS = ["aarch64", "x86_64"];
/** Over how many days a release reaches everyone, by version: 0 is everybody at once, for a security fix. The others take a week. */
const ROLLOUT = path.join(import.meta.dirname, "rollout.json");
/** All of these or none. Without them the Windows app is unsigned, and the draft says so. */
const WINDOWS = ["AZURE_ARTIFACT_SIGNING_ENDPOINT", "AZURE_ARTIFACT_SIGNING_ACCOUNT", "AZURE_ARTIFACT_SIGNING_PROFILE", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET", "AZURE_TENANT_ID"];
/** What else must be set: by the signing steps and the release job. */
const NEEDED = {
  "a Mac certificate": ["APPLE_CERTIFICATE_P12", "APPLE_CERTIFICATE_PASSWORD"],
  "Apple's notarization": ["APPLE_API_KEY_P8", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"],
  "the .rpm files' and the Linux repositories' signature": ["LINUX_REPO_GPG_KEY"],
};

/** The public keys that builds are given: the one in use, and the spare for when that one is lost. */
function publicKeys() {
  const keys = (process.env.NGTR_UPDATE_KEYS ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  if (new Set(keys).size < 2 || keys.some((k) => Buffer.from(k, "base64").length !== 32)) throw new Error("NGTR_UPDATE_KEYS must be the public keys of the update key and of its spare, with a comma between them.");
  return keys;
}

/** Read when the settings are looked at too, so that a mistake in it shows before anything is built. */
function rollout(version) {
  const all = JSON.parse(readFileSync(ROLLOUT, "utf8"));
  for (const [v, days] of Object.entries(all)) {
    if (!/^\d+\.\d+\.\d+$/.test(v) || !Number.isInteger(days) || days < 0 || days > 14) throw new Error(`rollout.json: "${v}" must be a version like 1.2.3, with a whole number of days from 0 to 14.`);
  }
  return all[version] ?? 7;
}

/** That the private key is one builds know. With another, no installed copy could ever update. */
function updateKey() {
  const known = publicKeys();
  let ours;
  try {
    const key = createPrivateKey(process.env.NGTR_UPDATE_SIGNING_KEY ?? "");
    if (key.asymmetricKeyType !== "ed25519") throw new Error();
    ours = createPublicKey(key).export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
  } catch {
    // Not why: a parser's message could quote the key.
    throw new Error("NGTR_UPDATE_SIGNING_KEY must be the private update key, an Ed25519 one as PEM.");
  }
  if (!known.includes(ours)) throw new Error("NGTR_UPDATE_SIGNING_KEY isn't the private half of a key in NGTR_UPDATE_KEYS.");
}

function ready() {
  const signsWindows = WINDOWS.some((n) => process.env[n]);
  const needed = signsWindows ? { ...NEEDED, "Windows signing": WINDOWS } : NEEDED;
  const wrong = Object.entries(needed).flatMap(([what, names]) => names.filter((n) => !process.env[n]).map((n) => `${n} is missing, for ${what}.`));
  for (const check of [updateKey, rollout]) {
    try {
      check();
    } catch (e) {
      wrong.push(e.message);
    }
  }
  const feed = URL.parse(process.env.NGTR_UPDATE_FEED ?? "");
  if (feed?.protocol !== "https:" || feed.pathname !== FEED || feed.search || feed.hash) wrong.push(`NGTR_UPDATE_FEED must be the website's https address with ${FEED}.`);
  if (wrong.length) throw new Error(`It can't be released:\n${wrong.map((w) => `  ${w}`).join("\n")}`);
  console.log("Everything a release needs is set.");
  if (!signsWindows) console.log(`${process.env.GITHUB_ACTIONS ? "::warning::" : ""}The Windows installers will not be signed: none of ${WINDOWS.join(", ")} is set.`);
}

function gather(artifacts, release, version, address) {
  updateKey();
  const days = rollout(version);
  if (!process.env.NEURALGTR_LINUX_REPO_KEY) throw new Error("NEURALGTR_LINUX_REPO_KEY isn't set, so the .rpm files and the Linux repositories can't be signed.");
  const from = readdirSync(artifacts, { recursive: true }).map((f) => path.join(artifacts, f));
  const names = Object.entries(PACKAGES).flatMap(([system, endings]) => PROCESSORS.flatMap((cpu) => endings.map((e) => `NeuralGTR-${version}-${system}-${cpu}.${e}`)));
  names.push(`neuralgtr-ngtr-${version}.tgz`);
  const missing = names.filter((n) => !from.some((f) => path.basename(f) === n));
  if (missing.length) throw new Error(`The release would be without:\n${missing.map((n) => `  ${n}`).join("\n")}`);
  mkdirSync(release, { recursive: true });
  if (readdirSync(release).length) throw new Error(`${release} isn't empty.`);
  for (const n of names) copyFileSync(from.find((f) => path.basename(f) === n), path.join(release, n));
  // It signs the .rpm files, so before anything takes their checksum.
  execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "..", "desktop", "scripts", "linux-repo.mjs"), release], { stdio: "inherit" });

  packAur(release, version);

  const known = publicKeys().map((k) => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(k, "base64").toString("base64url") }, format: "jwk" }));
  for (const [name, product, ...words] of [[ANSWER, "neuralgtr"], [BEFORE, "neuralgtr-native", "before"]]) {
    const answer = execFileSync(process.execPath, [path.join(import.meta.dirname, "release.mjs"), release, address, String(days), ...words], { encoding: "utf8" });
    const { signed, signatures } = JSON.parse(answer);
    const bytes = Buffer.from(signed, "base64");
    const message = Buffer.concat([Buffer.from(`${product}-update-v1\n`), bytes]);
    const said = JSON.parse(bytes.toString());
    const whole = said.product === product && Object.keys(said.files).length === 6 && said.rolloutDays === days;
    if (!whole || !known.some((k) => verify(null, message, k, Buffer.from(signatures[0], "base64")))) throw new Error(`${name} isn't whole.`);
    writeFileSync(path.join(release, name), answer);
  }

  const files = readdirSync(release).sort();
  writeFileSync(path.join(release, "SHA256SUMS.txt"), files.map((f) => `${createHash("sha256").update(readFileSync(path.join(release, f))).digest("hex")}  ${f}\n`).join(""));
  console.log(`${names.length - 1} packages, ngtr, the recipe for Arch and ${ANSWER} are in ${release}.`);
  const reach = days ? `reaches everybody over ${days} days` : "is for everybody at once";
  console.log(`${process.env.GITHUB_ACTIONS ? "::notice::" : ""}${version} ${reach} (app/packaging/rollout.json).`);
}

const [what, ...args] = process.argv.slice(2);
try {
  if (what === "ready") ready();
  else if (what === "gather" && args.length === 4) gather(...args);
  else throw new Error("Say ready, or gather <artifacts> <release> <version> <address>.");
} catch (e) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message.replaceAll("\n", "%0A")}` : e.message);
  process.exitCode = 1;
}
