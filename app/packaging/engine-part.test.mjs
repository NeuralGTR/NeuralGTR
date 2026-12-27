// What a package takes for its browser engine: node --test app/packaging/engine-part.test.mjs. The engine here is a made-up file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";

import { hasEngine, layEngine, pinned, WITHOUT } from "./engine-files.mjs";
import { unsigned } from "./windows-signed.mjs";

const folder = mkdtempSync(path.join(os.tmpdir(), "engine-part-"));
after(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => {
  delete process.env.NGTR_ENGINE_PARTS;
  delete process.env.NGTR_ENGINE_SUMS;
});
const key = `${process.platform}-${process.arch}`;

function handOver() {
  const [from, parts] = ["from", "parts"].map((n) => path.join(mkdtempSync(path.join(folder, "p-")), n));
  for (const d of [from, parts]) mkdirSync(d);
  writeFileSync(path.join(from, "program"), "the engine");
  const file = path.join(parts, `engine-${key}.tar`);
  execFileSync("tar", ["-cf", path.basename(file), "-C", from, "."], { cwd: parts });
  process.env.NGTR_ENGINE_PARTS = parts;
  process.env.NGTR_ENGINE_SUMS = JSON.stringify({ [key]: createHash("sha256").update(readFileSync(file)).digest("hex") });
  return { file, to: path.join(from, "..", "to") };
}

test("the engine that this run built is taken, and no other", async () => {
  const { file, to } = handOver();
  await layEngine(to);
  assert.equal(readFileSync(path.join(to, "program"), "utf8"), "the engine");
  appendFileSync(file, "\0");
  await assert.rejects(layEngine(`${to}2`), /isn't the engine that this run built/);
  process.env.NGTR_ENGINE_SUMS = "{}";
  await assert.rejects(layEngine(`${to}2`), /no hash/);
  delete process.env.NGTR_ENGINE_SUMS;
  await assert.rejects(layEngine(`${to}2`), /no hash/);
  handOver();
  rmSync(process.env.NGTR_ENGINE_PARTS, { recursive: true });
  await assert.rejects(layEngine(`${to}2`), /There is no/);
});

test("every package has an engine, but for those that are named", () => {
  for (const [system, name] of [["darwin", "macos"], ["win32", "windows"], ["linux", "linux"]]) {
    for (const arch of ["x64", "arm64"]) {
      if (WITHOUT.includes(`${system}-${arch}`)) {
        assert.equal(hasEngine(arch, system), false);
        assert.ok(!pinned().includes(`${system}-${arch}`), `${name} ${arch} has a Chromium now: take it off WITHOUT`);
      } else assert.ok(pinned().includes(`${system}-${arch}`), `${name} ${arch}`);
    }
  }
  assert.throws(() => hasEngine("riscv64", "linux"), /can't do without/);
  const other = process.arch === "x64" ? "arm64" : "x64";
  assert.throws(() => hasEngine(other, "linux"), /on that kind of computer only/);
});

test("a program or library that isn't signed is found", { skip: process.platform !== "win32" && "Windows only" }, () => {
  const dir = path.join(folder, "signed", "in it");
  mkdirSync(dir, { recursive: true });
  // Node has its makers' signature.
  const at = (name) => path.join(dir, name);
  copyFileSync(process.execPath, at("whole.exe"));
  writeFileSync(at("words.txt"), "not a program");
  assert.deepEqual(unsigned(path.dirname(dir)), []);
  copyFileSync(process.execPath, at("changed's.exe"));
  const bytes = readFileSync(at("changed's.exe"));
  bytes[bytes.length >> 1] ^= 1;
  writeFileSync(at("changed's.exe"), bytes);
  writeFileSync(at("nobody's.dll"), "MZ");
  assert.deepEqual(unsigned(path.dirname(dir)).map((f) => path.basename(f)).sort(), ["changed's.exe", "nobody's.dll"]);
});
