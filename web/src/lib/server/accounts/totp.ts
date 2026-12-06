import "server-only";

import { createHmac, randomBytes } from "node:crypto";

import { decrypt, encrypt } from "../sharing/crypto";

/**
 * Time-based one-time passwords (RFC 6238, the scheme every authenticator app uses): HMAC-SHA1,
 * 6 digits, 30-second steps. Secrets are 160 random bits, shown to the user as base32.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("Not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/**
 * How a secret is stored (`users.totp_secret`, `totp_pending`): AES-256-GCM under `NEURALGTR_DATA_KEY` with the account
 * as associated data, so a copy of the database or a backup can't make codes, and a value moved to another account
 * doesn't decrypt. Pending and active secrets share the context, so enabling copies one column to the other in SQL.
 */
const secretContext = (userId: string) => `totp:${userId}`;
export const sealTotpSecret = (userId: string, secret: string) => encrypt(secret, secretContext(userId));
export const openTotpSecret = (userId: string, stored: string) => decrypt(stored, secretContext(userId));

/**
 * Encrypts secrets stored before they were (plain base32, which never starts with `v1.`). Runs with the migrations
 * when the database opens, so every read after it sees only encrypted values.
 */
export async function sealPlainTotpSecrets(c: { query(text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }) {
  const { rows } = await c.query(
    "SELECT id, totp_secret, totp_pending FROM users WHERE totp_secret NOT LIKE 'v1.%' OR totp_pending NOT LIKE 'v1.%'",
    [],
  );
  for (const r of rows as { id: string; totp_secret: string | null; totp_pending: string | null }[]) {
    const seal = (v: string | null) => (v === null || v.startsWith("v1.") ? v : sealTotpSecret(r.id, v));
    await c.query("UPDATE users SET totp_secret = $1, totp_pending = $2 WHERE id = $3", [seal(r.totp_secret), seal(r.totp_pending), r.id]);
  }
}

export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** The 6-digit code for a time step (RFC 4226 HOTP with the step as the counter). */
export function hotp(secret: string, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const offset = mac[mac.length - 1] & 15;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/**
 * The time step a code matches, allowing one step of clock drift either way, or null. Callers
 * reject a step at or before the last one used, so a code can't be replayed.
 */
export function verifyTotp(secret: string, code: string, now = Date.now()): number | null {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  const step = stepAt(now);
  for (const s of [step, step - 1, step + 1]) if (hotp(secret, s) === digits) return s;
  return null;
}

/** The otpauth:// link authenticator apps import (tap on a phone, or type the secret). */
export function otpauthUri(secret: string, account: string, issuer = "NeuralGTR"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}
