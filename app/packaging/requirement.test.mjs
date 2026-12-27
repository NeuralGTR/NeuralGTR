// By what macOS knows the app again after an update (docs/product/desktop-core.md#the-keychain):
// `node --test app/packaging/requirement.test.mjs`. It signs a small app for this computer only, and touches no keychain.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { lasts, refuseUnlasting, requirementOf } from "./requirement.mjs";
import { ID } from "./stage.mjs";

const TEAM = "ABCDE12345";
// As codesign prints it for a Developer ID.
const good = `identifier "${ID}" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = ${TEAM}`;

test("a requirement lasts when it names the app and the team, and nothing else", () => {
  assert.ok(lasts(good, ID, TEAM));
  assert.ok(lasts(good.replace(`= ${TEAM}`, `= "${TEAM}"`), ID, TEAM));
  for (const [what, other] of [
    ["the hash of one version", 'cdhash H"0123456789abcdef0123456789abcdef01234567"'],
    ["a hash besides", `${good} and cdhash H"0123456789abcdef0123456789abcdef01234567"`],
    ["one version", `${good} and info[CFBundleShortVersionString] = "1.0.0"`],
    ["another team", good.replace(TEAM, "ZZZZZ12345")],
    ["another app", good.replace(ID, "com.neuralgtr.desktop")],
    ["any app of the team", good.replace(`identifier "${ID}" and `, "")],
  ])
    assert.ok(!lasts(other, ID, TEAM), what);
});

test("an app signed for this computer only is known by its hash, and is refused", { skip: process.platform !== "darwin" && "macOS only" }, () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "requirement-test-"));
  try {
    const bundle = path.join(folder, "Small.app");
    mkdirSync(path.join(bundle, "Contents/MacOS"), { recursive: true });
    const built = path.join(folder, "small");
    execFileSync("/usr/bin/cc", ["-x", "c", "-", "-o", built], { input: "int main(void) { return 0; }" });
    copyFileSync(built, path.join(bundle, "Contents/MacOS/small"));
    writeFileSync(path.join(bundle, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>small</string><key>CFBundleIdentifier</key><string>${ID}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
    execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", bundle], { stdio: "ignore" });
    assert.match(requirementOf(bundle), /^cdhash /);
    assert.throws(() => refuseUnlasting(bundle, TEAM), /ask for the user's password/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
