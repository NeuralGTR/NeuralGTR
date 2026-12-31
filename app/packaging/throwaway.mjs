// What the Mac trial has instead of a developer's certificate (docs/product/desktop-core.md#the-keychain-in-the-trial): a certificate made for one run,
// so that both versions are signed by the same one, and a keychain of its own for what the app keeps. On GitHub's machines only.
//   node app/packaging/throwaway.mjs make     prints the certificate's hash, for mac.mjs as NGTR_TRIAL_IDENTITY
//   node app/packaging/throwaway.mjs remove
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { requirementOf } from "./requirement.mjs";
import { OWN } from "./stage.mjs";
import { onlyForGitHub } from "./trial.mjs";

/** Of keychains that are gone after the run, with nothing real in them. */
const PASSWORD = "throwaway";
/** As the app names its entry: OWN in ngtr-package, USER in ngtr-keychain. */
const entry = (name) => ["-s", name, "-a", "sealing key"];
const certificates = path.join(os.homedir(), "Library", "Keychains", "ngtr-trial-certificate.keychain-db");

const security = (...args) => execFileSync("/usr/bin/security", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
/** The paths in what security lists: one a line, in quotes. */
const paths = (said) => said.split("\n").flatMap((l) => /^\s*"(.*)"\s*$/.exec(l)?.[1] ?? []);
const searched = () => paths(security("list-keychains", "-d", "user"));

function newKeychain(file) {
  security("create-keychain", "-p", PASSWORD, file);
  // It doesn't lock by itself.
  security("set-keychain-settings", file);
  security("unlock-keychain", "-p", PASSWORD, file);
  security("list-keychains", "-d", "user", "-s", file, ...searched().filter((f) => f !== file));
}

/** A certificate that signs programs and that nobody trusts, with its key, in `folder`. Gives its hash, by which codesign finds it. */
export function certificate(folder) {
  const at = (name) => path.join(folder, name);
  const openssl = (...args) => execFileSync("/usr/bin/openssl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(
    at("config"),
    "[req]\ndistinguished_name=name\nx509_extensions=use\nprompt=no\n[name]\nCN=Throwaway for a trial\n[use]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n",
  );
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", at("config"), "-keyout", at("key.pem"), "-out", at("certificate.pem"));
  openssl("pkcs12", "-export", "-inkey", at("key.pem"), "-in", at("certificate.pem"), "-out", at("both.p12"), "-passout", `pass:${PASSWORD}`);
  return /=([0-9A-F:]+)/.exec(openssl("x509", "-in", at("certificate.pem"), "-noout", "-fingerprint", "-sha1"))[1].replaceAll(":", "");
}

function make() {
  onlyForGitHub([]);
  const folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-certificate-"));
  try {
    const hash = certificate(folder);
    newKeychain(certificates);
    security("import", path.join(folder, "both.p12"), "-k", certificates, "-P", PASSWORD, "-T", "/usr/bin/codesign");
    // Without this, codesign would wait for somebody's yes.
    security("set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", PASSWORD, certificates);
    return hash;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A keychain for what the app keeps, as on a computer that never had it. `remove` puts back the one that was there. */
export function ownKeychain() {
  onlyForGitHub([]);
  const file = path.join(os.homedir(), "Library", "Keychains", `ngtr-trial-${process.pid}.keychain-db`);
  const before = paths(security("default-keychain", "-d", "user"))[0];
  newKeychain(file);
  security("default-keychain", "-d", "user", "-s", file);
  return {
    file,
    remove() {
      if (before) security("default-keychain", "-d", "user", "-s", before);
      security("delete-keychain", file);
    },
  };
}

/** The requirement by which macOS knows both versions, or an error when it would take the second for another program. */
export function sameProgram(first, second) {
  if (/\bcdhash\b/i.test(first + second)) throw new Error(`macOS knows a version by its hash, so the next one is another program to it:\n${first}\n${second}`);
  if (first !== second) throw new Error(`The two versions are two programs to macOS:\n${first}\n${second}`);
  return first;
}

/** The hash of one build, as macOS has it in an entry's list. */
export function hashOf(bundle) {
  const { stderr } = spawnSync("/usr/bin/codesign", ["-d", "-vvv", bundle], { encoding: "utf8" });
  const hash = /^CDHash=([0-9a-f]+)$/m.exec(stderr)?.[1];
  if (!hash) throw new Error(`${bundle} has no hash:\n${stderr}`);
  return hash;
}

/** Before an update: checks that the next version, a .zip in `packages`, is the same program to macOS, and does for the app's entry what only a
 * certificate from Apple does by itself. Gives what that leaves unshown. `name`: what an earlier version called the entry. */
export function readyForNext(bundle, packages, keychain, name = OWN) {
  const zips = readdirSync(packages).filter((f) => f.endsWith(".zip"));
  if (zips.length !== 1) throw new Error(`One .zip should be in ${packages}, not ${zips.length}.`);
  const folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-next-"));
  try {
    execFileSync("/usr/bin/ditto", ["-x", "-k", path.join(packages, zips[0]), folder]);
    const next = path.join(folder, path.basename(bundle));
    const known = sameProgram(requirementOf(bundle), requirementOf(next));
    const list = [bundle, next].map((b) => `cdhash:${hashOf(b)}`).join(",");
    security("set-generic-password-partition-list", "-S", list, ...entry(name), "-k", PASSWORD, keychain.file);
    return `macOS knows both versions by: ${known}
      NOT SHOWN HERE: that a release's update opens the keychain without a question. macOS also keeps a list of teams with each entry, and only a
      certificate from Apple has a team. This trial wrote the next version into that list itself. The rehearsal with real signatures has to show it.`;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (process.argv[2] === "make") console.log(make());
  else if (process.argv[2] === "remove") {
    onlyForGitHub([]);
    security("delete-keychain", certificates);
  } else throw new Error("make or remove?");
}
