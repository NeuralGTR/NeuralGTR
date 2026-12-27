// winget's entry for a release: node --test app/packaging/winget.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const folder = mkdtempSync(path.join(os.tmpdir(), "winget-test-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const write = (sums, version = "1.2.3") => {
  writeFileSync(path.join(folder, "SHA256SUMS.txt"), sums);
  const to = path.join(folder, "entry");
  return { to, ...spawnSync(process.execPath, [path.join(import.meta.dirname, "winget.mjs"), folder, version, "2026-12-28", to], { encoding: "utf8" }) };
};
const sums = (cpus) => cpus.map((cpu, i) => `${"ab"[i].repeat(64)}  NeuralGTR-1.2.3-windows-${cpu}.exe\n`).join("");

test("each processor has the release's own installer with its sum, and the product is the installer's", () => {
  const { to, status, stderr } = write(sums(["x86_64", "aarch64"]));
  assert.equal(status, 0, stderr);
  assert.equal(readdirSync(to).length, 3);
  const text = readFileSync(path.join(to, "NeuralGTR.NeuralGTR.installer.yaml"), "utf8");
  const [x64, arm64] = text.split("- Architecture: ").slice(1);
  assert.ok(x64.startsWith("x64\n") && x64.includes("/v1.2.3/NeuralGTR-1.2.3-windows-x86_64.exe") && x64.includes("A".repeat(64)), x64);
  assert.ok(arm64.startsWith("arm64\n") && arm64.includes("/v1.2.3/NeuralGTR-1.2.3-windows-aarch64.exe") && arm64.includes("B".repeat(64)), arm64);
  assert.match(text, /^ProductCode: '\{[0-9A-F-]{36}\}_is1'$/m);
});

test("a release without one of them, and a test version, get no entry", () => {
  assert.match(write(sums(["x86_64"])).stderr, /windows-aarch64\.exe isn't in/);
  assert.notEqual(write(sums(["x86_64", "aarch64"]), "1.2.3-beta.1").status, 0);
});
