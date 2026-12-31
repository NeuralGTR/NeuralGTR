// A release archive pinned by its SHA-256 (llama-server.json, ripgrep.json): downloaded once into build/cache/ and
// checked on every run, so a file replaced after the pin was made is never unpacked.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "build", "cache");
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** How long to wait before each new try, once a connection was lost. */
const WAITS_MS = [2_000, 10_000, 30_000];
/** The connection was the trouble. An answer, a certificate that isn't right or a wrong file is no reason to ask again. */
const lost = (e) => /^(UND_ERR_(SOCKET|\w+_TIMEOUT)|ECONN(RESET|REFUSED|ABORTED)|ETIMEDOUT|EPIPE|E(NET|HOST)(UNREACH|DOWN)|ENOTFOUND|EAI_AGAIN)$/.test(e?.cause?.code);

async function downloaded(url) {
  for (let tried = 0; ; tried++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (!lost(e) || tried === WAITS_MS.length) throw e;
      console.warn(`${url}: the connection was lost (${e.cause.code}). Trying again in ${WAITS_MS[tried] / 1000} s.`);
      await new Promise((done) => setTimeout(done, WAITS_MS[tried]));
    }
  }
}

/** The archive's path in the cache; throws when what the address serves isn't the pinned file. */
export async function pinnedArchive(url, entry) {
  mkdirSync(cache, { recursive: true });
  const file = path.join(cache, entry.file);
  if (existsSync(file) && sha256(file) === entry.sha256) return file;
  writeFileSync(file, await downloaded(url));
  const got = sha256(file);
  if (got !== entry.sha256) {
    rmSync(file, { force: true });
    throw new Error(`${entry.file} has SHA-256 ${got}, but ${entry.sha256} is pinned`);
  }
  return file;
}
