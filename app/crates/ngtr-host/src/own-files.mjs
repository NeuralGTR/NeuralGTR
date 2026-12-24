// Runs before anything else in the host, in the processes it starts and in its threads, of a packaged Mac app
// (docs/product/desktop-core.md#only-its-own-host): Node gets code, and the host's data files, only when their bytes are
// the ones the app was built with. The app gives it as an argument, with OWN filled in, so no file can change it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { root, list } = OWN;
const { readFileSync, readFile } = fs;
const later = fs.promises.readFile;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

const text = readFileSync(path.join(root, "host-files.txt"));
if (hash(text) !== list) throw new Error("The list of the app's files isn't the app's own.");
const files = new Map(text.toString("utf8").split("\n").filter(Boolean).map((line) => [line.slice(66), line.slice(0, 64)]));
const folders = new Set([...files.keys()].map((f) => f.split("/")[0]));
const roots = [...new Set([path.resolve(root), fs.realpathSync(root)])];

/** Its name in the list's folders; null for a file of anyone else's. */
function named(file) {
  for (const r of roots) {
    const name = path.relative(r, file).split(path.sep).join("/");
    if (folders.has(name.split("/")[0])) return name;
  }
  return null;
}

function check(name, bytes) {
  if (files.get(name) !== hash(bytes)) throw new Error(`${name} isn't the app's own. Install the app again.`);
}

registerHooks({
  load(url, context, next) {
    if (!url.startsWith("file:")) {
      if (url.startsWith("node:")) return next(url, context);
      throw new Error("Only the app's own files are run.");
    }
    const loaded = next(url, context);
    const file = fileURLToPath(url);
    const name = named(file);
    if (name === null || loaded.source === null || loaded.source === undefined) throw new Error(`${file} isn't the app's own.`);
    // What is run, not what a second look at the file would give.
    check(name, loaded.source);
    return loaded;
  },
});

const nameOf = (file) => {
  if (typeof file === "number" || typeof file?.fd === "number") return null;
  return named(path.resolve(file instanceof URL ? fileURLToPath(file) : String(file)));
};
const encodingOf = (o) => (typeof o === "string" ? o : o?.encoding);
function given(name, bytes, o) {
  check(name, bytes);
  const encoding = encodingOf(o);
  return encoding && encoding !== "buffer" ? bytes.toString(encoding) : bytes;
}
fs.readFileSync = (file, o) => {
  const name = nameOf(file);
  return name === null ? readFileSync(file, o) : given(name, readFileSync(file), o);
};
fs.promises.readFile = async (file, o) => {
  const name = nameOf(file);
  return name === null ? later(file, o) : given(name, await later(file), o);
};
fs.readFile = (file, o, done = o) => {
  const name = nameOf(file);
  if (name === null) return done === o ? readFile(file, done) : readFile(file, o, done);
  const options = done === o ? undefined : o;
  readFile(file, (error, bytes) => {
    if (error) return done(error);
    let value;
    try {
      value = given(name, bytes, options);
    } catch (e) {
      return done(e);
    }
    done(null, value);
  });
};
syncBuiltinESMExports();
