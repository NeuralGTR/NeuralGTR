import "server-only";

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Encryption at rest for shared chats (docs/product/sharing.md#storage-and-encryption) and synced account data (docs/product/sync.md): AES-256-GCM, a fresh 96-bit IV
 * per value, and the row it belongs to as associated data, so a value copied into another row
 * fails to decrypt. Stored as `v1.<base64url(iv | tag | ciphertext)>`.
 *
 * The key is `NEURALGTR_DATA_KEY` (any long random string, e.g. `openssl rand -base64 48`). Without
 * it, a key file next to the local database is made once (`data.key`, mode 600), which keeps local
 * development working but sits on the same disk as the data, so set the variable on a server
 * (with a hosted Postgres, the key file would not even be kept when the server restarts).
 */

let cached: { source: string; key: Buffer } | null = null;

/** Next to the local database folder (`NEURALGTR_DB`, default `web/.data/pglite`): `web/.data/data.key`. */
function keyFile(): string {
  const dbPath = process.env.NEURALGTR_DB || `${process.cwd()}/.data/pglite`;
  return `${dirname(dbPath)}/data.key`;
}

function loadKey(): Buffer {
  const env = process.env.NEURALGTR_DATA_KEY?.trim();
  const inMemory = process.env.NEURALGTR_DB === "memory://" || process.env.VITEST;
  const source = env ? `env:${env}` : inMemory ? "memory" : `file:${keyFile()}`;
  if (cached?.source === source) return cached.key;
  let secret: string;
  if (env) {
    if (env.length < 32) throw new Error("NEURALGTR_DATA_KEY must be at least 32 characters (openssl rand -base64 32).");
    secret = env;
  } else if (inMemory) {
    secret = randomBytes(32).toString("base64");
  } else {
    const file = keyFile();
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600 });
      console.warn(`NEURALGTR_DATA_KEY is not set: shared chats are encrypted with a new key in ${file}. Set the variable on a server.`);
    }
    chmodSync(file, 0o600);
    secret = readFileSync(file, "utf8").trim();
  }
  // Any string works as the secret; the AES key is its SHA-256.
  cached = { source, key: createHash("sha256").update(`neuralgtr-data-key:${secret}`).digest() };
  return cached.key;
}

/**
 * A keyed hash (HMAC-SHA256, base64url) of `text` for `purpose`: stable while the data key is, and useless without
 * it. For identifiers that must be matched but never stored as they are (a guest's network, the usage allowance).
 */
export const keyedHash = (purpose: string, text: string) => createHmac("sha256", loadKey()).update(`${purpose}\0${text}`).digest("base64url");

export const encrypt = (plain: string, context: string) => encryptWith(loadKey(), plain, context);
export const decrypt = (stored: string, context: string) => decryptWith(loadKey(), stored, context);

/** `encrypt` with another 32-byte key (account sync uses a key per user, lib/server/sync/store.ts). */
export function encryptWith(key: Buffer, plain: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

export function decryptWith(key: Buffer, stored: string, context: string): string {
  if (!stored.startsWith("v1.")) throw new Error("Unknown encrypted value format.");
  const raw = Buffer.from(stored.slice(3), "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

/** Tests: forget the cached key (e.g. after changing NEURALGTR_DATA_KEY). */
export function resetKeyForTests() {
  cached = null;
}
