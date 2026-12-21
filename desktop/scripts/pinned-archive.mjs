// A release archive pinned by its SHA-256 (llama-server.json, ripgrep.json): downloaded once into build/cache/ and
// checked on every run, so a file replaced after the pin was made is never unpacked.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build", "cache");
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The archive's path in the cache; throws when what the address serves isn't the pinned file. */
export async function pinnedArchive(url, entry) {
  mkdirSync(cache, { recursive: true });
  const file = path.join(cache, entry.file);
  if (existsSync(file) && sha256(file) === entry.sha256) return file;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const got = sha256(file);
  if (got !== entry.sha256) {
    rmSync(file, { force: true });
    throw new Error(`${entry.file} has SHA-256 ${got}, but ${entry.sha256} is pinned`);
  }
  return file;
}
