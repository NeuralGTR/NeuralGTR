import "server-only";

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";

import type { PasskeyInfo } from "@/lib/accounts/types";
import { cleanName } from "@/lib/accounts/validate";

import { newToken, sha256 } from "./crypto";
import { db } from "./db";
import { AccountError, assertCanSignIn, audit, getUser, recentFailures, startSession, type Client, type UserRow } from "./store";

/**
 * Passkeys (WebAuthn, docs/accounts.md#passkeys): sign in with the device's fingerprint, face or PIN,
 * or a password manager, instead of typing a password. The server keeps only each passkey's public
 * key; the private key never leaves the device. Every ceremony needs user verification, so a passkey
 * sign-in is a strong sign-in on its own (it skips the authenticator code and opens the admin console).
 * Verification is done by SimpleWebAuthn (MIT, `@simplewebauthn/server`).
 */

export const RP_NAME = "NeuralGTR";
const CHALLENGE_MS = 5 * 60_000;
export const MAX_PASSKEYS = 20;

/** Where passkeys are bound: the RP ID (a domain) and the page origins allowed to use them. */
export interface RelyingParty {
  rpID: string;
  origins: string[];
}

/**
 * `NEURALGTR_PASSKEY_RP_ID` (e.g. `example.com`, so passkeys made on the product also work on
 * `admin.example.com`) and `NEURALGTR_PASSKEY_ORIGINS` (comma-separated, e.g.
 * `https://example.com,https://admin.example.com`). Without them: this request's own host and origin,
 * which is right for one host and for local development (`http://localhost` counts as secure).
 */
export function relyingParty(request: Request): RelyingParty {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host")?.split(",")[0].trim() || request.headers.get("host") || url.host;
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const proto = forwarded === "https" || url.protocol === "https:" ? "https" : "http";
  const rpID = process.env.NEURALGTR_PASSKEY_RP_ID?.trim().toLowerCase() || host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const origins = (process.env.NEURALGTR_PASSKEY_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return { rpID, origins: origins.length ? origins : [`${proto}://${host}`] };
}

// ---------------------------------------------------------------- challenges

/** Saves a one-time challenge; returns the cookie token that names it. */
function saveChallenge(purpose: "register" | "login", challenge: string, userId: string | null): string {
  const token = newToken();
  const now = Date.now();
  db().prepare("DELETE FROM auth_challenges WHERE expires_at < ?").run(now);
  db()
    .prepare("INSERT INTO auth_challenges (id, user_id, purpose, challenge, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(sha256(token), userId, purpose, challenge, now, now + CHALLENGE_MS);
  return token;
}

/** Takes (and deletes, so it works once) the challenge a cookie names. */
function takeChallenge(token: unknown, purpose: "register" | "login", userId: string | null): string {
  if (typeof token !== "string" || !token) throw new AccountError("That passkey request expired. Try again.", 401);
  const id = sha256(token);
  const row = db().prepare("SELECT * FROM auth_challenges WHERE id = ?").get(id) as
    | { user_id: string | null; purpose: string; challenge: string; expires_at: number }
    | undefined;
  db().prepare("DELETE FROM auth_challenges WHERE id = ?").run(id);
  if (!row || row.purpose !== purpose || row.user_id !== userId || row.expires_at < Date.now()) {
    throw new AccountError("That passkey request expired. Try again.", 401);
  }
  return row.challenge;
}

// ---------------------------------------------------------------- stored passkeys

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  transports: string;
  name: string;
  device_type: string;
  backed_up: number;
  rp_id: string;
  created_at: number;
  last_used_at: number | null;
}

const toInfo = (r: PasskeyRow): PasskeyInfo => ({
  id: r.id,
  name: r.name,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  synced: r.device_type === "multiDevice",
  backedUp: !!r.backed_up,
});

export function listPasskeys(userId: string): PasskeyInfo[] {
  const rows = db().prepare("SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at").all(userId) as unknown as PasskeyRow[];
  return rows.map(toInfo);
}

export function deletePasskey(userId: string, id: string, client: Client): boolean {
  const changed = Number(db().prepare("DELETE FROM passkeys WHERE user_id = ? AND id = ?").run(userId, id).changes) > 0;
  if (changed) audit("account.passkey_remove", { actor: userId, target: userId, ip: client.ip });
  return changed;
}

export function renamePasskey(userId: string, id: string, name: unknown): PasskeyInfo {
  const clean = cleanName(name).slice(0, 60);
  if (!clean) throw new AccountError("Give the passkey a name.");
  const changed = Number(db().prepare("UPDATE passkeys SET name = ? WHERE user_id = ? AND id = ?").run(clean, userId, id).changes);
  if (!changed) throw new AccountError("No such passkey.", 404);
  return listPasskeys(userId).find((p) => p.id === id)!;
}

// ---------------------------------------------------------------- adding a passkey

/** WebAuthn's user handle: the account id (opaque, never the email), as bytes. */
const userHandle = (user: UserRow) => new TextEncoder().encode(user.id);

/** Options for `navigator.credentials.create`, and the challenge cookie token. The caller has checked the password. */
export async function registrationOptions(
  user: UserRow,
  rp: RelyingParty,
): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; token: string }> {
  const existing = db().prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").all(user.id) as { id: string; transports: string }[];
  if (existing.length >= MAX_PASSKEYS) throw new AccountError(`You can keep up to ${MAX_PASSKEYS} passkeys. Remove one first.`, 409);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.rpID,
    userName: user.email,
    userID: userHandle(user),
    userDisplayName: user.name || user.email,
    attestationType: "none",
    // The same passkey can't be added twice.
    excludeCredentials: existing.map((c) => ({ id: c.id, transports: JSON.parse(c.transports) as string[] })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  return { options, token: saveChallenge("register", options.challenge, user.id) };
}

/** Checks the browser's answer and saves the passkey. `name` defaults to the device ("Chrome on macOS"). */
export async function finishRegistration(
  user: UserRow,
  token: unknown,
  response: unknown,
  rp: RelyingParty,
  name: string,
  client: Client,
): Promise<PasskeyInfo> {
  const challenge = takeChallenge(token, "register", user.id);
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
    });
  } catch {
    throw new AccountError("That passkey couldn't be checked. Try again.");
  }
  if (!verified.verified) throw new AccountError("That passkey couldn't be checked. Try again.");
  const { credential, credentialDeviceType, credentialBackedUp } = verified.registrationInfo;
  if (db().prepare("SELECT 1 FROM passkeys WHERE id = ?").get(credential.id)) throw new AccountError("That passkey is already added.", 409);
  const count = (db().prepare("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?").get(user.id) as { n: number }).n;
  if (count >= MAX_PASSKEYS) throw new AccountError(`You can keep up to ${MAX_PASSKEYS} passkeys. Remove one first.`, 409);
  db()
    .prepare(
      `INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, device_type, backed_up, rp_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      credential.id,
      user.id,
      Buffer.from(credential.publicKey).toString("base64url"),
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      cleanName(name).slice(0, 60) || "Passkey",
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      rp.rpID,
      Date.now(),
    );
  audit("account.passkey_add", { actor: user.id, target: user.id, ip: client.ip, detail: { synced: credentialDeviceType === "multiDevice" } });
  return listPasskeys(user.id).find((p) => p.id === credential.id)!;
}

// ---------------------------------------------------------------- signing in with a passkey

/** Options for `navigator.credentials.get` with no account named: the browser offers the passkeys it has for this site. */
export async function authenticationOptions(rp: RelyingParty): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; token: string }> {
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: "required" });
  return { options, token: saveChallenge("login", options.challenge, null) };
}

const FAILED = "That passkey didn't work. Try again, or sign in with your password.";

/**
 * Checks a passkey sign-in and starts a session. The same error for an unknown passkey and a bad
 * signature. The signature counter must go up (when the authenticator keeps one), which catches a
 * cloned key; the account rules (suspended, admin console) are the same as for a password.
 */
export async function finishAuthentication(
  token: unknown,
  response: unknown,
  rp: RelyingParty,
  client: Client,
): Promise<{ token: string; user: UserRow }> {
  const challenge = takeChallenge(token, "login", null);
  const r = response as AuthenticationResponseJSON | null;
  const id = typeof r?.id === "string" ? r.id : "";
  const row = id ? (db().prepare("SELECT * FROM passkeys WHERE id = ?").get(id) as PasskeyRow | undefined) : undefined;
  if (!row) {
    audit("auth.passkey_failed", { ip: client.ip, detail: { reason: "unknown passkey" } });
    throw new AccountError(FAILED, 401);
  }
  const user = getUser(row.user_id);
  if (!user) throw new AccountError(FAILED, 401);
  if (recentFailures(user.id, "auth.passkey_failed", 15 * 60_000) >= 20) {
    throw new AccountError("Too many failed passkey sign-ins for this account. Try again in 15 minutes.", 429, 15 * 60_000);
  }
  // A discoverable passkey says whose it is; it must be this account's.
  const handle = r?.response?.userHandle;
  let ok = !handle || Buffer.from(handle, "base64url").toString() === user.id;
  let info;
  if (ok) {
    try {
      const verified = await verifyAuthenticationResponse({
        response: r!,
        expectedChallenge: challenge,
        expectedOrigin: rp.origins,
        expectedRPID: row.rp_id,
        credential: {
          id: row.id,
          publicKey: new Uint8Array(Buffer.from(row.public_key, "base64url")),
          counter: row.counter,
          transports: JSON.parse(row.transports) as string[],
        },
        requireUserVerification: true,
      });
      ok = verified.verified;
      info = verified.authenticationInfo;
    } catch {
      ok = false;
    }
  }
  if (!ok || !info) {
    audit("auth.passkey_failed", { target: user.id, ip: client.ip });
    throw new AccountError(FAILED, 401);
  }
  // The RP ID must be the one this server answers for now (a passkey from another site setup can't be used here).
  if (row.rp_id !== rp.rpID) {
    audit("auth.passkey_failed", { target: user.id, ip: client.ip, detail: { reason: "other RP ID" } });
    throw new AccountError(FAILED, 401);
  }
  assertCanSignIn(user, client, "passkey");
  db()
    .prepare("UPDATE passkeys SET counter = ?, backed_up = ?, last_used_at = ? WHERE id = ?")
    .run(info.newCounter, info.credentialBackedUp ? 1 : 0, Date.now(), row.id);
  return { token: startSession(user, client, "passkey"), user };
}
