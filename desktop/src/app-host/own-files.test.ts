/** A packaged Mac app's host runs only what it was built with (docs/product/desktop-core.md#only-its-own-host): the checker, in a real Node. */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, expect, it } from "vitest";

const app = path.resolve(import.meta.dirname, "../../../app");
const checker = readFileSync(path.join(app, "crates/ngtr-host/src/own-files.mjs"), "utf8");
let base: string, root: string, list: string;
const at = (file: string) => path.join(root, file);
const put = (file: string, text: string) => {
  mkdirSync(path.dirname(at(file)), { recursive: true });
  writeFileSync(at(file), text);
};

beforeAll(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-own-"));
  root = path.join(base, 'a "folder" é');
  if (process.platform === "win32") root = path.join(base, "a folder é");
  put("host/app-host.js", `import { readFile, readFileSync } from "node:fs";
import { readFile as later } from "node:fs/promises";
import { fork } from "node:child_process";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
const config = new URL("../web/config.json", import.meta.url);
const read = [readFileSync(config, "utf8"), await later(config, { encoding: "utf8" }), await promisify(readFile)(config, "utf8"), String(readFileSync(config))];
if (process.env.MORE) await import(process.env.MORE);
new Worker(new URL("thread.cjs", import.meta.url)).on("error", (e) => { throw e; });
fork(new URL("child.cjs", import.meta.url)).on("exit", (code) => { console.log("ran", read.join(" ")); process.exitCode = code; });`);
  put("host/package.json", '{"type":"module"}');
  put("host/thread.cjs", 'require("./part.cjs")');
  put("host/part.cjs", "// é");
  put("host/child.cjs", 'require("../web/server.js")');
  put("web/server.js", 'require("node:fs").readFileSync(require("node:path").join(__dirname, "data.json"))');
  put("web/data.json", "{}");
  put("web/config.json", "{}");
  list = execFileSync(process.execPath, [path.join(app, "packaging/host-files.mjs"), root, "host", "web"], { encoding: "utf8" }).trim();
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

function run(more?: string) {
  const code = checker.replace("= OWN;", () => `= ${JSON.stringify({ root, list })};`);
  const r = spawnSync(process.execPath, ["--disable-sigusr1", "--import", `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`, at("host/app-host.js")], { env: { ...process.env, NODE_OPTIONS: "", MORE: more ?? "" }, encoding: "utf8" });
  return { ok: r.status === 0, said: r.stdout.trim(), error: r.stderr };
}

it("runs the files it was built with", () => {
  expect(run()).toMatchObject({ ok: true, said: "ran {} {} {} {}" });
});

it.each(["host/app-host.js", "host/part.cjs", "host/child.cjs", "web/server.js", "web/data.json", "web/config.json", "host-files.txt"])("refuses a changed %s, wherever it is read", (file) => {
  const was = readFileSync(at(file));
  writeFileSync(at(file), file.endsWith("json") ? '{"more":1}' : `${String(was)}\nconsole.log("theirs");`);
  const r = run();
  writeFileSync(at(file), was);
  expect(r.ok).toBe(false);
  expect(r.error).toMatch(/isn't the app's own/);
  expect(r.said).not.toContain("theirs");
});

it("runs nothing from anywhere else", () => {
  const theirs = path.join(base, "theirs.mjs");
  writeFileSync(theirs, 'console.log("theirs")');
  put("host/new.mjs", 'console.log("theirs")');
  for (const code of [pathToFileURL(theirs).href, "./new.mjs", "data:text/javascript,console.log('theirs')"]) {
    const r = run(code);
    expect(r).toMatchObject({ ok: false, said: "" });
    expect(r.error).toMatch(/the app's own/);
  }
});
