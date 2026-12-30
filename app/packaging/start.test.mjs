// What linux/start.sh starts, and with what: node --test app/packaging/start.test.mjs (skipped on Windows).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const skip = process.platform === "win32";

/** Starts it through a link, as /usr/bin's, beside two programs that say who they are. `whole`: how the whole one answers --version. */
function started(whole, env = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-start-"));
  try {
    copyFileSync(path.join(import.meta.dirname, "linux", "start.sh"), path.join(dir, "start"));
    const says = (name, code) => `#!/bin/sh\n[ "$1" = --version ] && exit ${code}\necho "${name} [$1] \${SNAP-none} \${SNAP_NAME-none} \${SNAP_REVISION-none}"\n`;
    writeFileSync(path.join(dir, "neuralgtr-desktop"), says("whole", whole));
    writeFileSync(path.join(dir, "neuralgtr-desktop-plain"), says("plain", 0));
    for (const f of ["start", "neuralgtr-desktop", "neuralgtr-desktop-plain"]) chmodSync(path.join(dir, f), 0o755);
    symlinkSync("start", path.join(dir, "link"));
    return execFileSync(path.join(dir, "link"), ["two words"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...env } }).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the whole program where it can start, the plain one elsewhere, with the same words", { skip }, () => {
  assert.equal(started(0), "whole [two words] none none none");
  assert.equal(started(127), "plain [two words] none none none");
});

test("in the Snap, WebKitGTK isn't told of one, and the app still is", { skip }, () => {
  const snap = { SNAP: "/snap/neuralgtr-desktop/7", SNAP_NAME: "neuralgtr-desktop", SNAP_REVISION: "7" };
  assert.equal(started(0, snap), "whole [two words] /snap/neuralgtr-desktop/7 none none");
});
