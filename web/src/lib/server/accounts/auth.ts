import "server-only";

/** Sign-in, two-step verification and device sessions. */

import type { DeviceSession } from "@/lib/accounts/types";
import { deviceName } from "@/lib/accounts/client";
import { normalizeEmail } from "@/lib/accounts/validate";
import { hashPassword, needsRehash, newRecoveryCodes, newToken, normalizeRecoveryCode, sha256, verifyPassword } from "./crypto";
import { adminNeedsMfa } from "@/lib/surface";
import { all, count, get, run } from "./db";
import { newTotpSecret, openTotpSecret, otpauthUri, sealTotpSecret, verifyTotp } from "./totp";
import { AccountError, ADMIN_IDLE_MS, ADMIN_MAX_MS, audit, type Client, DAY_MS, MFA_FIRST, MFA_MINUTES, passkeyCount, SESSION_DAYS, SESSION_MAX_DAYS, sessionSurface, type UserRow } from "./core";
import { accountAlert, getUser, getUserByEmail, requireReauth } from "./users";
import { mailLink } from "@/lib/server/mail/mail";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

export type SignInResult = { kind: "session"; token: string; user: UserRow } | { kind: "mfa"; token: string };

/**
 * Checks email + password. With two-step verification on, returns a short-lived challenge
 * token instead of a session; `completeMfa` turns it into one. The same error for an unknown
 * email and a wrong password, so sign-in doesn't reveal who has an account.
 */
export async function signIn(emailInput: unknown, password: unknown, client: Client): Promise<SignInResult> {
  const email = normalizeEmail(emailInput);
  const user = email ? await getUserByEmail(email) : undefined;
  // Hash anyway for unknown emails, so the response time doesn't reveal them either.
  const ok = await verifyPassword(typeof password === "string" ? password : "", user?.password_hash ?? DUMMY_HASH);
  // Per account, across IPs and restarts (the in-memory limits in the route reset with the process):
  // 20 wrong passwords in 15 minutes pause password sign-in for that account. A passkey still works.
  if (user && (await recentFailures(user.id, "auth.login_failed", 15 * 60_000)) >= LOGIN_FAILS_MAX) {
    throw new AccountError(errorText("accounts.lockedOut"), 429, 15 * 60_000);
  }
  if (!user || !ok) {
    await audit("auth.login_failed", { target: user?.id, ip: client.ip, detail: { email: email ?? String(emailInput).slice(0, 80) } });
    throw new AccountError(errorText("accounts.wrongLogin"), 401);
  }
  await assertCanSignIn(user, client, "password");
  if (needsRehash(user.password_hash)) {
    await run("UPDATE users SET password_hash = ? WHERE id = ?", await hashPassword(password as string), user.id);
  }
  if (user.totp_secret) return { kind: "mfa", token: await mfaChallenge(user.id, client) };
  return { kind: "session", token: await startSession(user, client, "password"), user };
}

/** A 10-minute two-step challenge: what a sign-in gets when two-step verification is on, before the code. */
export const mfaChallenge = (userId: string, client: Client): Promise<string> => createSession(userId, client, "mfa");

/**
 * The account rules every sign-in method checks once it knows who is signing in: the account is
 * active, and on the admin console it is an admin. A password alone never opens the console where a
 * strong sign-in is required: that takes the two-step code (then `completeMfa`) or a passkey.
 */
export async function assertCanSignIn(user: UserRow, client: Client, via: "password" | "passkey" | "google") {
  if (user.status !== "active") {
    await audit("auth.login_blocked", { target: user.id, ip: client.ip });
    throw new AccountError(user.suspended_reason ? `This account is suspended: ${user.suspended_reason}` : "This account is suspended.", 403);
  }
  const where = await sessionSurface();
  if (where === "admin" && user.role !== "admin") {
    await audit("auth.login_blocked", { target: user.id, ip: client.ip, detail: { surface: "admin" } });
    throw new AccountError(errorText("admin.adminSignInOnly"), 403);
  }
  if (via === "password" && where === "admin" && adminNeedsMfa("admin") && !user.totp_secret) {
    await audit("auth.login_blocked", { target: user.id, ip: client.ip, detail: { surface: "admin", reason: "no two-step sign-in" } });
    throw new AccountError((await passkeyCount(user.id)) ? "Sign in to the admin console with your passkey." : MFA_FIRST, 403);
  }
}

/**
 * The browser extension's sessions (device-links.ts): accepted only as a bearer token on the routes that ask for it
 * (`currentUser(request, { bearer: true })`: the model routes behind `gate` such as chat and models, who is signed in,
 * sign-out), never as a cookie.
 */
export const EXTENSION_METHOD = "extension";
/** ngtr's sessions (`ngtr login`, docs/product/desktop.md#ngtr-and-your-account): bearer-only like the extension's. */
export const CLI_METHOD = "cli";
/** Sessions that are a bearer token on the routes that accept one, and never a cookie. */
export const BEARER_METHODS: ReadonlySet<string> = new Set([EXTENSION_METHOD, CLI_METHOD]);
/** NeuralGTR Desktop's sessions (device-links.ts), held by its main process and never by a page. */
export const DESKTOP_METHOD = "desktop";

/** Sign-in methods that are more than a password: the admin console accepts only these (`adminHandler`). */
export const STRONG_METHODS = new Set(["totp", "recovery", "passkey"]);

const LOGIN_FAILS_MAX = 20;

const DUMMY_HASH = "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** A new signed-in session (after every check passed); `method` is how: password, totp, recovery or passkey. */
export async function startSession(user: UserRow, client: Client, method: string): Promise<string> {
  const device = deviceName(client.userAgent);
  const isNew = await isNewDevice(user.id, device);
  const token = await createSession(user.id, client, "session", method);
  await run("UPDATE users SET last_login_at = ?, last_seen_at = ? WHERE id = ?", Date.now(), Date.now(), user.id);
  await audit("auth.login", { actor: user.id, target: user.id, ip: client.ip, detail: { method, device, ...(isNew ? { newDevice: true } : {}) } });
  if (isNew) accountAlert(user, { kind: "new-device", email: user.email, device, ip: client.ip, at: Date.now(), accountLink: mailLink("/account") });
  return token;
}

/** How far back a device counts as known: one that signed in within this time is not new. */
const KNOWN_DEVICE_DAYS = 180;

/**
 * A sign-in from a kind of device ("Firefox on Windows") this account has not used in the last 180
 * days: not among its live sessions nor its recent sign-ins. The first sign-in of an account is
 * never new (that device just signed up), nor is one with no recorded device yet (sessions from
 * before devices were recorded), so nobody gets an alert for nothing. It is the browser and system,
 * not the full user agent, so a browser update doesn't count as a new device.
 */
async function isNewDevice(userId: string, device: string): Promise<boolean> {
  const since = Date.now() - KNOWN_DEVICE_DAYS * DAY_MS;
  const logins = await all<{ detail: string }>(
    "SELECT detail FROM audit WHERE target_id = ? AND action = 'auth.login' AND at > ? ORDER BY id DESC LIMIT 500",
    userId,
    since,
  );
  const sessions = await all<{ user_agent: string }>("SELECT user_agent FROM sessions WHERE user_id = ? AND kind = 'session'", userId);
  const known = new Set<string>(sessions.filter((s) => s.user_agent).map((s) => deviceName(s.user_agent)));
  for (const l of logins) {
    const d = (JSON.parse(l.detail) as { device?: unknown }).device;
    if (typeof d === "string") known.add(d);
  }
  if (!known.size) return false;
  return !known.has(device);
}

/** Second step of sign-in: a code from the authenticator app, or a recovery code. */
export async function completeMfa(challenge: string, code: unknown, client: Client): Promise<{ token: string; user: UserRow }> {
  const row = await get<{ id: string; user_id: string; expires_at: number; attempts: number }>(
    "SELECT * FROM sessions WHERE id = ? AND kind = 'mfa'",
    sha256(challenge),
  );
  if (!row || row.expires_at < Date.now()) throw new AccountError(errorText("accounts.signInExpired"), 401);
  if (row.attempts >= 5) {
    await run("DELETE FROM sessions WHERE id = ?", row.id);
    throw new AccountError(errorText("accounts.tooManyCodes"), 429);
  }
  const user = await getUser(row.user_id);
  if (!user || user.status !== "active" || !user.totp_secret) throw new AccountError(errorText("accounts.signInExpired"), 401);
  // Per account, across challenges and IPs: someone who has the password can't keep restarting
  // sign-in to guess codes (10 wrong codes in 15 minutes locks the second step for a while).
  if ((await recentFailures(user.id, "auth.mfa_failed", 15 * 60_000)) >= MFA_FAILS_MAX) {
    await run("DELETE FROM sessions WHERE id = ?", row.id);
    throw new AccountError(errorText("accounts.codesLockedOut"), 429, 15 * 60_000);
  }
  const method = await checkSecondFactor(user, code);
  if (!method) {
    await run("UPDATE sessions SET attempts = attempts + 1 WHERE id = ?", row.id);
    await audit("auth.mfa_failed", { target: user.id, ip: client.ip });
    throw new AccountError(errorText("accounts.wrongCode"), 401);
  }
  // Deleting the challenge is what claims it: of two requests with the same good code, one gets the session.
  if (!(await run("DELETE FROM sessions WHERE id = ?", row.id))) throw new AccountError(errorText("accounts.signInExpired"), 401);
  return { token: await startSession(user, client, method), user };
}

const MFA_FAILS_MAX = 10;

/** How many `action` entries the audit log has for an account within the last `windowMs`. */
export function recentFailures(userId: string, action: string, windowMs: number): Promise<number> {
  return count("SELECT COUNT(*) AS n FROM audit WHERE target_id = ? AND action = ? AND at > ?", userId, action, Date.now() - windowMs);
}

/** "totp" or "recovery" when the code is good (and uses it up), else null. */
async function checkSecondFactor(user: UserRow, code: unknown): Promise<string | null> {
  if (typeof code !== "string" || !user.totp_secret) return null;
  const step = verifyTotp(openTotpSecret(user.id, user.totp_secret), code);
  // Each write only lands if the row is still as read, so a code can't be used twice at once.
  if (step !== null && step > user.totp_last_step) {
    if (await run("UPDATE users SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?", step, user.id, step)) return "totp";
    return null;
  }
  const hashes = JSON.parse(user.recovery_codes) as string[];
  const h = sha256(normalizeRecoveryCode(code));
  if (normalizeRecoveryCode(code).length === 12 && hashes.includes(h)) {
    const left = JSON.stringify(hashes.filter((x) => x !== h));
    if (await run("UPDATE users SET recovery_codes = ? WHERE id = ? AND recovery_codes = ?", left, user.id, user.recovery_codes)) return "recovery";
  }
  return null;
}

async function createSession(userId: string, client: Client, kind: "session" | "mfa", method = ""): Promise<string> {
  const token = newToken();
  const now = Date.now();
  const where = await sessionSurface();
  const expires = now + (kind === "mfa" ? MFA_MINUTES * 60_000 : where === "admin" ? ADMIN_IDLE_MS : SESSION_DAYS * DAY_MS);
  // SESSION_DAYS < SESSION_MAX_DAYS, so a new product session starts at its idle expiry.
  await run(
    "INSERT INTO sessions (id, user_id, kind, surface, created_at, last_seen_at, expires_at, ip, user_agent, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    sha256(token),
    userId,
    kind,
    where,
    now,
    now,
    expires,
    client.ip,
    client.userAgent.slice(0, 300),
    method,
  );
  return token;
}

/**
 * What a session is called after a visit: the app it was made in, at the version it is on now, once that app updates.
 * Any other change keeps the name from sign-in, so a session used somewhere else still shows where it came from.
 */
function updatedAgent(stored: string, now = ""): string {
  const app = /^NeuralGTR-(?:Desktop|ngtr)\//.exec(stored)?.[0];
  return app && now.startsWith(app) ? now.slice(0, 300) : stored;
}

/**
 * The signed-in user for a session cookie, or null. Only sessions of this process's surface
 * count: a product session is not an admin console session, and the other way round. Sessions
 * slide: each visit (at most every 5 minutes) pushes the idle expiry out, 30 days for the product
 * and an hour for the admin console. Each also has an absolute end that use doesn't move: 90 days
 * after sign-in for the product, 12 hours for the console (and only while still an admin).
 */
export async function userForSession(
  token: string | undefined,
  client?: Client,
): Promise<{ user: UserRow; sessionId: string; method: string } | null> {
  if (!token) return null;
  const id = sha256(token);
  const where = await sessionSurface();
  const row = await get<{ user_id: string; created_at: number; expires_at: number; last_seen_at: number; method: string; user_agent: string }>(
    "SELECT * FROM sessions WHERE id = ? AND kind = 'session' AND surface = ?",
    id,
    where,
  );
  const now = Date.now();
  if (!row) return null;
  const cap = row.created_at + (where === "admin" ? ADMIN_MAX_MS : SESSION_MAX_DAYS * DAY_MS);
  if (row.expires_at < now || cap < now) {
    await run("DELETE FROM sessions WHERE id = ?", id);
    return null;
  }
  const user = await getUser(row.user_id);
  if (!user || user.status !== "active") return null;
  if (where === "admin" && user.role !== "admin") return null;
  if (now - row.last_seen_at > 5 * 60_000) {
    const expires = Math.min(cap, now + (where === "admin" ? ADMIN_IDLE_MS : SESSION_DAYS * DAY_MS));
    await run("UPDATE sessions SET last_seen_at = ?, expires_at = ?, ip = COALESCE(NULLIF(?, ''), ip), user_agent = ? WHERE id = ?", now, expires, client?.ip ?? "", updatedAgent(row.user_agent, client?.userAgent), id);
    await run("UPDATE users SET last_seen_at = ? WHERE id = ?", now, user.id);
  }
  return { user, sessionId: id, method: row.method };
}

/** Whether the user has the browser extension signed in now: a live session it made (EXTENSION_METHOD). */
export async function hasExtensionSession(userId: string): Promise<boolean> {
  const row = await get<{ n: number }>(
    "SELECT 1 AS n FROM sessions WHERE user_id = ? AND kind = 'session' AND method = ? AND expires_at > ? LIMIT 1",
    userId,
    EXTENSION_METHOD,
    Date.now(),
  );
  return !!row;
}

export async function endSession(token: string | undefined) {
  if (token) await run("DELETE FROM sessions WHERE id = ?", sha256(token));
}

export async function listSessions(userId: string, currentId?: string): Promise<DeviceSession[]> {
  const rows = await all<{
    id: string;
    surface: "app" | "admin";
    created_at: number;
    last_seen_at: number;
    expires_at: number;
    ip: string;
    user_agent: string;
    method: string;
  }>("SELECT * FROM sessions WHERE user_id = ? AND kind = 'session' AND expires_at > ? ORDER BY last_seen_at DESC", userId, Date.now());
  return rows.map((r) => ({
    // The row id is a hash of the token, so it is safe to hand out as the session's name.
    id: r.id,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    expiresAt: r.expires_at,
    ip: r.ip,
    userAgent: r.user_agent,
    admin: r.surface === "admin",
    method: r.method || undefined,
    current: r.id === currentId,
  }));
}

/** Signs out every device of a user except `keep` (a session id). Returns how many. */
export function revokeSessions(userId: string, keep?: string): Promise<number> {
  return run("DELETE FROM sessions WHERE user_id = ? AND id != ?", userId, keep ?? "");
}

/**
 * Gives a session a new token and returns it; the old token stops working at once. Its sign-in
 * time, method and absolute end stay. Used after a security change (OWASP: renew the session id
 * when the privilege level changes), so a token copied before the change is worth nothing after it.
 */
export async function rotateSession(sessionId: string): Promise<string | undefined> {
  const token = newToken();
  return (await run("UPDATE sessions SET id = ? WHERE id = ? AND kind = 'session'", sha256(token), sessionId)) ? token : undefined;
}

/**
 * After a change to how an account signs in (password, email, two-step, passkeys): every other
 * device is signed out and this one (`keep`) gets a new token, returned for its cookie.
 */
export async function secureSessions(userId: string, keep?: string): Promise<string | undefined> {
  await revokeSessions(userId, keep);
  return keep ? rotateSession(keep) : undefined;
}

/** How long a fresh sign-in counts as "yes, it is really the account's owner" for a sensitive change. */
export const REAUTH_MINUTES = 5;

/** Marks this session as just re-authenticated (a fresh Google sign-in for an account with no password). */
export const markReauthenticated = (sessionId: string) =>
  run("UPDATE sessions SET reauth_at = ? WHERE id = ? AND kind = 'session'", Date.now(), sessionId);

/** Whether this session confirmed its owner within REAUTH_MINUTES. */
export async function recentlyReauthenticated(sessionId: string | undefined): Promise<boolean> {
  if (!sessionId) return false;
  const row = await get<{ reauth_at: number | null }>("SELECT reauth_at FROM sessions WHERE id = ? AND kind = 'session'", sessionId);
  return !!row?.reauth_at && row.reauth_at > Date.now() - REAUTH_MINUTES * 60_000;
}

export async function revokeSession(userId: string, sessionId: string): Promise<boolean> {
  return (await run("DELETE FROM sessions WHERE user_id = ? AND id = ?", userId, sessionId)) > 0;
}

/** Starts authenticator setup. Needs the password, so a borrowed session can't lock the owner out with its own app. */
export async function beginTotpSetup(userId: string, password: unknown, sessionId?: string): Promise<{ secret: string; uri: string }> {
  const user = (await getUser(userId))!;
  if (user.totp_secret) throw new AccountError(errorText("accounts.totpOn"), 409);
  await requireReauth(user, password, sessionId);
  const secret = newTotpSecret();
  await run("UPDATE users SET totp_pending = ? WHERE id = ?", sealTotpSecret(userId, secret), userId);
  return { secret, uri: otpauthUri(secret, user.email) };
}

/**
 * Turns two-step verification on once the user proves their app has the secret. Returns recovery
 * codes (shown once). Other devices, signed in with the password alone, are signed out, and this
 * device's session gets a new token.
 */
export async function enableTotp(
  userId: string,
  code: unknown,
  client: Client,
  keepSession?: string,
): Promise<{ codes: string[]; token?: string }> {
  const user = (await getUser(userId))!;
  if (!user.totp_pending) throw new AccountError(errorText("accounts.totpRestart"), 409);
  const step = typeof code === "string" ? verifyTotp(openTotpSecret(userId, user.totp_pending), code) : null;
  if (step === null) throw new AccountError(errorText("accounts.totpWrongCode"));
  const codes = newRecoveryCodes();
  await run(
    "UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ?, recovery_codes = ?, updated_at = ? WHERE id = ?",
    step,
    JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))),
    Date.now(),
    userId,
  );
  await audit("account.2fa_enable", { actor: userId, target: userId, ip: client.ip });
  return { codes, token: await secureSessions(userId, keepSession) };
}

/** Turns two-step verification off; signs out other devices and rotates this one, like a password change. */
export async function disableTotp(userId: string, password: unknown, client: Client, keepSession?: string): Promise<string | undefined> {
  const user = (await getUser(userId))!;
  await requireReauth(user, password, keepSession);
  await clearTotp(userId);
  await audit("account.2fa_disable", { actor: userId, target: userId, ip: client.ip });
  accountAlert(user, { kind: "two-step-off", email: user.email, at: Date.now(), accountLink: mailLink("/account") });
  return secureSessions(userId, keepSession);
}

export const clearTotp = (userId: string) =>
  run("UPDATE users SET totp_secret = NULL, totp_pending = NULL, recovery_codes = '[]', updated_at = ? WHERE id = ?", Date.now(), userId);

export async function regenerateRecoveryCodes(userId: string, password: unknown, client: Client, sessionId?: string): Promise<string[]> {
  const user = (await getUser(userId))!;
  await requireReauth(user, password, sessionId);
  if (!user.totp_secret) throw new AccountError(errorText("accounts.totpOff"), 409);
  const codes = newRecoveryCodes();
  await run("UPDATE users SET recovery_codes = ? WHERE id = ?", JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))), userId);
  await audit("account.recovery_codes", { actor: userId, target: userId, ip: client.ip });
  return codes;
}

export const recoveryCodesLeft = (u: UserRow) => (JSON.parse(u.recovery_codes) as string[]).length;
