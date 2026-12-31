// What keeps an incomplete app, or one unsigned by mistake, out of a release: node --test app/packaging/draft.test.mjs. Its keys are made here
// and thrown away. What signs the Linux files is played by a script (skipped on Windows, where no release is gathered).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const skip = process.platform === "win32";
const folder = mkdtempSync(path.join(os.tmpdir(), "draft-test-"));
after(() => rmSync(folder, { recursive: true, force: true }));

// The scripts beside a rollout.json of the test's own.
const here = path.join(folder, "app", "packaging");
const theirs = path.join(folder, "desktop", "scripts");
for (const d of [here, theirs]) mkdirSync(d, { recursive: true });
writeFileSync(
  path.join(theirs, "linux-repo.mjs"),
  `import { appendFileSync, readdirSync, writeFileSync } from "node:fs";
const [out] = process.argv.slice(2);
if (!process.env.NEURALGTR_LINUX_REPO_KEY) throw new Error("no key");
for (const f of readdirSync(out)) if (f.endsWith(".rpm")) appendFileSync(out + "/" + f, " signed");
writeFileSync(out + "/desktop-apt-InRelease", "signed");
`,
);
mkdirSync(path.join(here, "linux"));
for (const f of ["draft.mjs", "release.mjs", "aur.mjs", "linux/PKGBUILD", "linux/SRCINFO"]) copyFileSync(path.join(import.meta.dirname, f), path.join(here, f));
const rollout = (days) => writeFileSync(path.join(here, "rollout.json"), typeof days === "string" ? days : JSON.stringify(days));
rollout({});
const pair = (name) => {
  const file = path.join(folder, name);
  return { public: execFileSync(process.execPath, [path.join(here, "release.mjs"), "key", file], { encoding: "utf8" }).trim(), private: readFileSync(file, "utf8") };
};
const [inUse, spare, other] = ["in-use", "spare", "other"].map(pair);

const SET = Object.fromEntries(
  ["APPLE_CERTIFICATE_P12", "APPLE_CERTIFICATE_PASSWORD", "APPLE_API_KEY_P8", "APPLE_API_KEY_ID", "APPLE_API_ISSUER", "LINUX_REPO_GPG_KEY"].map((n) => [n, "made up"]),
);
const WINDOWS = Object.fromEntries(
  ["AZURE_ARTIFACT_SIGNING_ENDPOINT", "AZURE_ARTIFACT_SIGNING_ACCOUNT", "AZURE_ARTIFACT_SIGNING_PROFILE", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET", "AZURE_TENANT_ID"].map((n) => [n, "made up"]),
);
const env = {
  ...SET,
  ...WINDOWS,
  NGTR_UPDATE_SIGNING_KEY: inUse.private,
  NGTR_UPDATE_KEYS: `${inUse.public},${spare.public}`,
  NGTR_UPDATE_FEED: "https://example.com/updates/app/latest.json",
  NEURALGTR_LINUX_REPO_KEY: "made up",
};
const draft = (args, change = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(here, "draft.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env, ...change } });
  return { ok: status === 0, said: stdout + stderr };
};

test("with everything set it is ready, and with any one thing missing it isn't and names it", () => {
  assert.ok(draft(["ready"]).ok);
  for (const name of Object.keys(env).filter((n) => n !== "NEURALGTR_LINUX_REPO_KEY")) {
    const { ok, said } = draft(["ready"], { [name]: "" });
    assert.ok(!ok && said.includes(name), `${name}: ${said}`);
  }
});

test("Windows may go unsigned when nothing of its signing is set, which is said, and never with a part of it", () => {
  const none = Object.fromEntries(Object.keys(WINDOWS).map((n) => [n, ""]));
  const { ok, said } = draft(["ready"], none);
  assert.ok(ok && said.includes("will not be signed"), said);
  assert.ok(!draft(["ready"]).said.includes("will not be signed"));
  for (const name of Object.keys(WINDOWS)) assert.ok(!draft(["ready"], { ...none, [name]: "made up" }).ok, name);
  for (const name of Object.keys(env).filter((n) => !(n in WINDOWS) && n !== "NEURALGTR_LINUX_REPO_KEY")) {
    const without = draft(["ready"], { ...none, [name]: "" });
    assert.ok(!without.ok && without.said.includes(name), name);
  }
});

test("a key no build knows, no spare, and a feed that isn't ours are refused, and no key is printed", () => {
  for (const change of [
    { NGTR_UPDATE_SIGNING_KEY: other.private },
    { NGTR_UPDATE_SIGNING_KEY: "not a key" },
    { NGTR_UPDATE_KEYS: inUse.public },
    { NGTR_UPDATE_KEYS: `${inUse.public},${inUse.public}` },
    { NGTR_UPDATE_KEYS: `${inUse.public},short` },
    { NGTR_UPDATE_FEED: "http://example.com/updates/app/latest.json" },
    { NGTR_UPDATE_FEED: "https://example.com/updates/desktop" },
  ]) {
    const { ok, said } = draft(["ready"], change);
    assert.ok(!ok, JSON.stringify(change));
    assert.ok(!said.includes("PRIVATE") && !said.includes("not a key"));
  }
});

const VERSION = "1.2.3";
const SYSTEMS = { macos: ["dmg", "zip"], windows: ["exe"], linux: ["deb", "rpm", "AppImage", "tar.xz", "flatpak", "snap"] };
const NAMES = Object.entries(SYSTEMS).flatMap(([s, endings]) => ["aarch64", "x86_64"].flatMap((cpu) => endings.map((e) => `NeuralGTR-${VERSION}-${s}-${cpu}.${e}`)));
NAMES.push(`neuralgtr-ngtr-${VERSION}.tgz`);

const AUR = `NeuralGTR-${VERSION}-linux-aur.tar.gz`;

/** Gathers made-up packages. */
function gathered(names, change) {
  const dir = mkdtempSync(path.join(folder, "release-"));
  const [artifacts, release] = [path.join(dir, "artifacts"), path.join(dir, "release")];
  mkdirSync(path.join(artifacts, "one"), { recursive: true });
  for (const n of names) writeFileSync(path.join(artifacts, "one", n), n);
  return { release, ...draft(["gather", artifacts, release, VERSION, "https://example.com/v1.2.3"], change) };
}

test("a whole release has every package, the signed .rpm files, the answer and all checksums", { skip }, () => {
  const { release, ok, said } = gathered(NAMES);
  assert.ok(ok, said);
  const files = readdirSync(release).filter((f) => f !== "SHA256SUMS.txt").sort();
  assert.deepEqual(files, [...NAMES, AUR, "NeuralGTR-latest.json", BEFORE, "desktop-apt-InRelease"].sort());
  const sum = (f) => createHash("sha256").update(readFileSync(path.join(release, f))).digest("hex");
  assert.equal(readFileSync(path.join(release, "SHA256SUMS.txt"), "utf8"), files.map((f) => `${sum(f)}  ${f}\n`).join(""));
  for (const f of files.filter((f) => f.endsWith(".rpm"))) assert.match(readFileSync(path.join(release, f), "utf8"), / signed$/);
  const answer = signedBy(release);
  assert.equal(answer.version, VERSION);
  assert.deepEqual(Object.keys(answer.files).sort(), ["linux-aarch64", "linux-x86_64", "macos-aarch64", "macos-x86_64", "windows-aarch64", "windows-x86_64"]);
  const zip = `NeuralGTR-${VERSION}-macos-aarch64.zip`;
  assert.deepEqual(answer.files["macos-aarch64"], { url: `https://example.com/v1.2.3/${zip}`, size: zip.length, sha256: sum(zip) });
  // 0.7.0 is told of the same files, in the words it knows. Without that it would never update.
  const { product, published, ...rest } = signedBy(release, BEFORE);
  assert.deepEqual([answer.product, product], ["neuralgtr", "neuralgtr-native"]);
  assert.deepEqual({ ...rest, published: answer.published, product: answer.product }, answer);
  assert.ok(Math.abs(published - answer.published) < 60);
});

test("the recipe for Arch names the release's own .deb files, with their sums, in both of its files", { skip }, () => {
  const { release } = gathered(NAMES);
  const [recipe, info] = ["PKGBUILD", ".SRCINFO"].map((f) => execFileSync("tar", ["-xzOf", path.join(release, AUR), `neuralgtr-desktop-bin/${f}`], { encoding: "utf8" }));
  for (const cpu of ["x86_64", "aarch64"]) {
    const deb = `NeuralGTR-${VERSION}-linux-${cpu}.deb`;
    const sum = createHash("sha256").update(readFileSync(path.join(release, deb))).digest("hex");
    assert.ok(recipe.includes(`/v${VERSION}/${deb}")`) && recipe.includes(`sha256sums_${cpu}=('${sum}')`), recipe);
    assert.ok(info.includes(`/v${VERSION}/${deb}\n\tsha256sums_${cpu} = ${sum}\n`), info);
  }
  assert.ok(!/@\w+@|SKIP/.test(recipe + info));
});

const BEFORE = "NeuralGTR-Native-latest.json";
const signedBy = (release, name = "NeuralGTR-latest.json") => JSON.parse(Buffer.from(JSON.parse(readFileSync(path.join(release, name), "utf8")).signed, "base64"));

test("a release takes a week to reach everyone, unless rollout.json says otherwise for its version", { skip }, () => {
  for (const [days, want] of [
    [{}, 7],
    [{ [VERSION]: 0 }, 0],
    [{ "1.2.2": 0, "1.2.4": 0 }, 7],
    [{ [VERSION]: 3 }, 3],
  ]) {
    rollout(days);
    const { release, ok, said } = gathered(NAMES);
    assert.ok(ok, said);
    assert.equal(signedBy(release).rolloutDays, want);
    assert.match(said, want ? new RegExp(`over ${want} days`) : /everybody at once/);
  }
  rollout({});
});

test("a rollout.json that can't be meant is told before anything is built", () => {
  for (const days of [{ "v1.2.3": 0 }, { "1.2": 0 }, { "1.2.3": -1 }, { "1.2.3": 15 }, { "1.2.3": "0" }, { "1.2.3": null }, "{"]) {
    rollout(days);
    assert.ok(!draft(["ready"]).ok, JSON.stringify(days));
  }
  rollout({});
  assert.ok(draft(["ready"]).ok);
});

test("without any one package, with another version's, or without a key there is no release", { skip }, () => {
  for (const n of NAMES) assert.ok(gathered(NAMES.filter((m) => m !== n)).said.includes(n));
  assert.ok(!gathered(NAMES.map((n) => n.replace(VERSION, "1.2.2"))).ok);
  for (const change of [{ NGTR_UPDATE_SIGNING_KEY: "" }, { NGTR_UPDATE_SIGNING_KEY: other.private }, { NEURALGTR_LINUX_REPO_KEY: "" }]) {
    const { ok, release } = gathered(NAMES, change);
    assert.ok(!ok);
    assert.ok(!existsSync(release) || !readdirSync(release).some((f) => f.endsWith("latest.json")));
  }
});
