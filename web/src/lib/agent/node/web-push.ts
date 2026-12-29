/**
 * Web Push from the agent host to a paired phone (docs/product/phone.md#notifications): the standard browsers use
 * (RFC 8030 delivery, RFC 8291 message encryption, RFC 8292 VAPID), so no push-service account is needed. Each pairing
 * gets its own VAPID key, made on the computer; the phone subscribes with it and hands over its subscription through
 * the pairing's encrypted channel. The message is encrypted for that phone's subscription keys, so the push service
 * (Google, Mozilla, Apple, Microsoft) carries only ciphertext.
 *
 * Node only (node:crypto).
 */

import { createECDH, createHash, createHmac, createPrivateKey, createCipheriv, generateKeyPairSync, randomBytes, sign } from "node:crypto";

import type { PushTarget, VapidKeys } from "@/lib/pairing/pairing";

export interface PushMessage {
  kind: "waiting" | "finished";
  session: string;
  title: string;
  body: string;
}

/**
 * The push services a subscription may point at (HTTPS only). A phone sends its own endpoint, so anything else is
 * refused: the computer never posts to an address a device made up (an intranet host, a local server).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(updates\.)?push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export function pushEndpointAllowed(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const u = new URL(raw);
  return u.protocol === "https:" && !u.username && !u.password && (u.port === "" || u.port === "443") && PUSH_HOSTS.some((h) => h.test(u.hostname));
}

const b64 = (b: Buffer) => b.toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url");

export function vapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = publicKey.export({ format: "jwk" });
  const priv = privateKey.export({ format: "jwk" });
  return { publicKey: b64(Buffer.concat([Buffer.from([4]), unb64(pub.x!), unb64(pub.y!)])), privateKey: priv.d! };
}

/** The `Authorization: vapid` header for one endpoint (RFC 8292): an ES256 token for the push service's origin. */
export function vapidAuth(endpoint: string, keys: VapidKeys, subject: string): string {
  const raw = unb64(keys.publicKey);
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64(raw.subarray(1, 33)), y: b64(raw.subarray(33, 65)) }, format: "jwk" });
  const part = (o: object) => b64(Buffer.from(JSON.stringify(o)));
  const data = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })}`;
  const signature = sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${data}.${b64(signature)}, k=${keys.publicKey}`;
}

const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

/** RFC 8291 (aes128gcm): the body for one subscription, a single record. */
export function encryptPush(sub: { p256dh: string; auth: string }, payload: string): Buffer {
  const uaPublic = unb64(sub.p256dh);
  const authSecret = unb64(sub.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new Error("The phone's subscription keys aren't valid.");
  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const salt = randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // The payload, then the delimiter of the last record (no padding).
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Pushes one phone may get per hour, so a loop or a bug can't flood it (the push services are free). */
export const PUSHES_PER_HOUR = 30;
/** How long a push service keeps an undelivered message (a phone that's off). */
const TTL_SECONDS = 4 * 3600;
const PUSH_TIMEOUT_MS = 15_000;

export type PushResult = "sent" | "gone" | "capped" | "refused" | "failed";

/** Sends to pairings, with an hourly cap per pairing. "gone" means the subscription expired: forget it. */
export function pushSender() {
  const sent = new Map<string, number[]>();
  return async (pairing: string, target: PushTarget, subject: string, m: PushMessage): Promise<PushResult> => {
    if (!pushEndpointAllowed(target.endpoint)) return "refused";
    const now = Date.now();
    const recent = (sent.get(pairing) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= PUSHES_PER_HOUR) return "capped";
    sent.set(pairing, [...recent, now]);
    try {
      const res = await fetch(target.endpoint, {
        method: "POST",
        headers: {
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(TTL_SECONDS),
          Urgency: m.kind === "waiting" ? "high" : "normal",
          // A newer message about the same session replaces one not yet delivered.
          Topic: createHash("sha256").update(m.session).digest("base64url").slice(0, 32),
          Authorization: vapidAuth(target.endpoint, target.vapid, subject),
        },
        body: new Uint8Array(encryptPush(target, JSON.stringify(m))),
        redirect: "error",
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (res.status === 404 || res.status === 410) return "gone";
      return res.ok ? "sent" : "failed";
    } catch {
      return "failed";
    }
  };
}
