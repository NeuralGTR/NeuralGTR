// What a trial says is left of an app that should have ended: node --test app/packaging/trial.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";

import { related, stillThere } from "./trial.mjs";

test("a program that is left is named with what started it and what it started", () => {
  const all = [
    { pid: "1", parent: "0", words: "/sbin/init" },
    { pid: "20", parent: "1", words: "/tmp/Used.AppImage" },
    { pid: "21", parent: "20", words: "/tmp/.mount_Used/neuralgtr-desktop" },
    { pid: "22", parent: "21", words: "/tmp/.mount_Used/node main.js" },
    { pid: "23", parent: "22", words: "rg --files" },
    { pid: "30", parent: "1", words: "/usr/bin/openbox" },
    // Two that name each other, as numbers are used again.
    { pid: "40", parent: "41", words: "NeuralGTR-Desktop" },
    { pid: "41", parent: "40", words: "bash" },
  ];
  assert.deepEqual(related(all, ["neuralgtr-desktop"]).map((p) => p.pid), ["1", "20", "21", "22", "23", "40", "41"]);
  assert.deepEqual(related(all, ["not-there"]), []);
});

test("it finds one that really runs, with its command line", async () => {
  const mark = `ngtr-left-${process.pid}`;
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", mark], { stdio: "ignore" });
  try {
    const said = await stillThere([mark], "node");
    assert.match(said, new RegExp(`^${child.pid} \\(from ${process.pid}, .*${mark}`, "m"));
  } finally {
    child.kill();
  }
});
