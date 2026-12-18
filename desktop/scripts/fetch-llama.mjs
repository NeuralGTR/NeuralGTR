// Fetches the llama-server the app bundles (docs/product/local-models.md#the-bundled-llama-server): llama.cpp's own
// release build for each processor given (default: this one), pinned with its SHA-256 in llama-server.json, into
// build/llama/<arch>/. Only llama-server, llama-quantize (for imported Safetensors models, src/local-convert.ts), the
// libraries they load and the licenses are kept.
// forge.config.js puts the matching folder in each package as resources/llama; `npm start` uses build/llama/<arch>.
// `node scripts/fetch-llama.mjs x64 arm64`. Archives are kept in build/cache/ and checked again on every run.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const pin = JSON.parse(readFileSync(path.join(root, "llama-server.json"), "utf8"));
const exe = process.platform === "win32" ? "llama-server.exe" : "llama-server";
const quantize = process.platform === "win32" ? "llama-quantize.exe" : "llama-quantize";

const LIB = /\.(dll|dylib)$|\.so(\.\d+)*$/;
/** A library's loader name: libx.so.1 or libx.1.dylib (one version number). */
const SONAME = /\.so\.\d+$|\.\d+\.dylib$/;
/** The other tools' code (llama-cli-impl, llama-bench-impl, ...): only the server's and llama-quantize's are needed. */
const OTHER_TOOL = /^(lib)?llama-(?!server-impl|quantize-impl)[a-z0-9-]+-impl\./;

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

async function archive(entry) {
  const cache = path.join(root, "build", "cache");
  mkdirSync(cache, { recursive: true });
  const file = path.join(cache, entry.file);
  if (existsSync(file) && sha256(file) === entry.sha256) return file;
  const url = `https://github.com/ggml-org/llama.cpp/releases/download/${pin.build}/${entry.file}`;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`fetch-llama: ${url} answered ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const got = sha256(file);
  if (got !== entry.sha256) {
    rmSync(file, { force: true });
    throw new Error(`fetch-llama: ${entry.file} has SHA-256 ${got}, llama-server.json pins ${entry.sha256}`);
  }
  return file;
}

/** Copies what the server needs from an unpacked release into `out`, links turned into files under their loader names. */
function pick(dir, out) {
  const names = readdirSync(dir);
  const linked = new Set(names.filter((n) => lstatSync(path.join(dir, n)).isSymbolicLink()).map((n) => realpathSync(path.join(dir, n))));
  for (const n of names) {
    const p = path.join(dir, n);
    const link = lstatSync(p).isSymbolicLink();
    let keep = n === exe || n === quantize || /^LICENSE/.test(n);
    if (LIB.test(n) && !OTHER_TOOL.test(n)) {
      // A link is kept only under the name the loader asks for; a fully versioned file only when no link reaches it.
      keep = link ? SONAME.test(n) : !linked.has(realpathSync(p));
    }
    if (keep) copyFileSync(realpathSync(p), path.join(out, n));
  }
  for (const tool of [exe, quantize]) if (!existsSync(path.join(out, tool))) throw new Error(`fetch-llama: no ${tool} in the archive`);
}

async function fetchArch(arch) {
  const key = `${process.platform}-${arch}`;
  const entry = pin.archives[key];
  if (!entry) throw new Error(`fetch-llama: no llama.cpp build pinned for ${key}`);
  const file = await archive(entry);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "llama-"));
  try {
    // bsdtar (macOS, Windows) reads zips too; Linux only gets .tar.gz.
    execFileSync("tar", ["-xf", file, "-C", tmp]);
    const top = readdirSync(tmp);
    const dir = top.length === 1 && lstatSync(path.join(tmp, top[0])).isDirectory() ? path.join(tmp, top[0]) : tmp;
    const out = path.join(root, "build", "llama", arch);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    pick(dir, out);
    // A build for this computer must start: a missing library shows here, not on a user's machine.
    if (arch === process.arch) {
      execFileSync(path.join(out, exe), ["--version"], { stdio: "ignore", timeout: 30_000 });
      // llama-quantize has no --version; --help prints its usage and exits 1, while a missing library fails to load.
      try {
        execFileSync(path.join(out, quantize), ["--help"], { stdio: "pipe", timeout: 30_000 });
      } catch (e) {
        if (!/usage/i.test(String(e.stdout) + String(e.stderr))) throw new Error(`fetch-llama: ${quantize} doesn't start: ${e.stderr || e.message}`, { cause: e });
      }
    }
    console.log(`llama-server ${pin.release} (${entry.file}) -> build/llama/${arch}/`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const arches = process.argv.slice(2).length ? process.argv.slice(2) : [process.arch];
for (const arch of arches) await fetchArch(arch);
