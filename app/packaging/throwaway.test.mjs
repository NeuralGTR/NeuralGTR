// What stands in for a developer's certificate in the Mac trial: `node --test app/packaging/throwaway.test.mjs`. It touches no keychain:
// that part runs on GitHub's machines only.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { certificate, hashOf, sameProgram } from "./throwaway.mjs";

const skip = process.platform !== "darwin" && "macOS only";
const known = `identifier "com.neuralgtr.native" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"`;

test("two versions are the same program only when macOS knows both by the same words, and by no hash of a build", () => {
  assert.equal(sameProgram(known, known), known);
  assert.throws(() => sameProgram(known, known.replace("0123", "3210")), /two programs/);
  // As they are when signed for this computer only, which is what the trial had before.
  assert.throws(() => sameProgram('cdhash H"01"', 'cdhash H"02"'), /by its hash/);
  assert.throws(() => sameProgram('cdhash H"01"', 'cdhash H"01"'), /by its hash/);
});

test("the certificate is for signing programs, and each one is new", { skip }, () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "throwaway-test-"));
  try {
    const first = certificate(folder);
    assert.match(first, /^[0-9A-F]{40}$/);
    const said = execFileSync("/usr/bin/openssl", ["x509", "-in", path.join(folder, "certificate.pem"), "-noout", "-text"], { encoding: "utf8" });
    assert.match(said, /Code Signing/);
    assert.match(said, /CA:FALSE/);
    assert.notEqual(certificate(folder), first);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a build's hash is read from its signature", { skip }, () => {
  assert.match(hashOf("/usr/bin/true"), /^[0-9a-f]{40}$/);
});

test("it makes no keychain outside of GitHub's machines", { skip }, () => {
  const env = { ...process.env, GITHUB_ACTIONS: "" };
  for (const what of ["make", "remove"]) {
    const { status, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "throwaway.mjs"), what], { encoding: "utf8", env });
    assert.notEqual(status, 0);
    assert.match(stderr, /only for GitHub's machines/);
  }
});
