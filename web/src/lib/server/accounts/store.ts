import "server-only";

import type {
  AdminSettings,
  AuditEntry,
  DeviceSession,
  Invite,
  PublicUser,
  Role,
  SignupMode,
  UsageDay,
  UsageSummary,
  UserStatus,
} from "@/lib/accounts/types";
import { cleanName, normalizeEmail, passwordProblem } from "@/lib/accounts/validate";

import {
  hashPassword,
  needsRehash,
  newId,
  newInviteCode,
  newRecoveryCodes,
  newToken,
  normalizeRecoveryCode,
  sha256,
  verifyPassword,
} from "./crypto";
import { adminNeedsMfa, surface } from "@/lib/surface";

import { db, transaction } from "./db";
import { newTotpSecret, otpauthUri, verifyTotp } from "./totp";

/** A failure the user should see, with its HTTP status. */
export class AccountError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    /** For 429: how long to wait, sent as Retry-After. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MFA_MINUTES = 10;
/** Admin console sessions end after an hour without use, and 12 hours after sign-in at the latest. */
export const MFA_FIRST =
  "The admin console needs a strong sign-in: a passkey or two-step verification. Add one in your account (Security) on the main site first.";
export const ADMIN_IDLE_MS = 60 * 60_000;
export const ADMIN_MAX_MS = 12 * 60 * 60_000;

/** Sessions made by this process: 'admin' on the admin host, 'app' everywhere else. */
const sessionSurface = (): "app" | "admin" => (surface() === "admin" ? "admin" : "app");
const RESET_HOURS = 24;

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  status: UserStatus;
  suspended_reason: string;
  totp_secret: string | null;
  totp_pending: string | null;
  totp_last_step: number;
  recovery_codes: string;
  daily_limit: number | null;
  created_at: number;
  updated_at: number;
  password_changed_at: number | null;
  last_login_at: number | null;
  last_seen_at: number | null;
}

export interface Client {
  ip: string;
  userAgent: string;
}

export const toPublic = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  status: u.status,
  twoFactor: !!u.totp_secret,
  passkeys: passkeyCount(u.id),
  createdAt: u.created_at,
});

export const passkeyCount = (userId: string) =>
  (db().prepare("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?").get(userId) as { n: number }).n;

export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

// ---------------------------------------------------------------- settings

export const DEFAULT_SETTINGS: AdminSettings = {
  signup: "open",
  dailyLimit: null,
  announcement: "",
  signupPromptEvery: 5,
  perMinute: 20,
  concurrent: 2,
};

export function getSettings(): AdminSettings {
  const rows = db().prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const out: AdminSettings = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows) if (key in out) (out as unknown as Record<string, unknown>)[key] = JSON.parse(value);
  return out;
}

export function updateSettings(patch: Partial<AdminSettings>): AdminSettings {
  const next = { ...getSettings() };
  if (patch.signup !== undefined) {
    if (!["open", "invite", "closed"].includes(patch.signup)) throw new AccountError("Unknown sign-up mode.");
    next.signup = patch.signup as SignupMode;
  }
  if (patch.dailyLimit !== undefined) next.dailyLimit = cleanLimit(patch.dailyLimit);
  if (patch.announcement !== undefined) next.announcement = String(patch.announcement).trim().slice(0, 500);
  if (patch.signupPromptEvery !== undefined) {
    const n = Math.round(Number(patch.signupPromptEvery));
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw new AccountError("The sign-up prompt interval must be 0-1000 messages.");
    next.signupPromptEvery = n;
  }
  for (const key of ["perMinute", "concurrent"] as const) {
    if (patch[key] === undefined) continue;
    const n = Math.round(Number(patch[key]));
    if (!Number.isFinite(n) || n < 0 || n > 10_000) throw new AccountError("Rate limits must be 0-10000 (0 = no limit).");
    next[key] = n;
  }
  const put = db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  transaction(() => {
    for (const [k, v] of Object.entries(next)) put.run(k, JSON.stringify(v));
  });
  return next;
}

/** A requests-per-day limit: a whole number >= 0, or null for unlimited. */
export function cleanLimit(value: unknown): number | null {
  if (value === null || value === "" || value === undefined) return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 0) throw new AccountError("A daily limit is a whole number of requests, or empty for no limit.");
  return n;
}

// ---------------------------------------------------------------- audit

export function audit(action: string, opts: { actor?: string | null; target?: string | null; ip?: string; detail?: object } = {}) {
  db()
    .prepare("INSERT INTO audit (at, actor_id, target_id, action, ip, detail) VALUES (?, ?, ?, ?, ?, ?)")
    .run(Date.now(), opts.actor ?? null, opts.target ?? null, action, opts.ip ?? "", JSON.stringify(opts.detail ?? {}));
}

export function auditEntries(opts: { target?: string; action?: string; limit?: number; offset?: number } = {}): {
  items: AuditEntry[];
  total: number;
} {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.target) {
    where.push("(a.target_id = ? OR a.actor_id = ?)");
    args.push(opts.target, opts.target);
  }
  if (opts.action) {
    where.push("a.action LIKE ?");
    args.push(`${opts.action}%`);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (db().prepare(`SELECT COUNT(*) AS n FROM audit a ${w}`).get(...args) as { n: number }).n;
  const rows = db()
    .prepare(
      `SELECT a.*, ua.email AS actor_email, ut.email AS target_email FROM audit a
       LEFT JOIN users ua ON ua.id = a.actor_id LEFT JOIN users ut ON ut.id = a.target_id
       ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, opts.limit ?? 50, opts.offset ?? 0) as {
    id: number;
    at: number;
    action: string;
    actor_id: string | null;
    actor_email: string | null;
    target_id: string | null;
    target_email: string | null;
    ip: string;
    detail: string;
  }[];
  return {
    total,
    items: rows.map((r) => ({
      id: r.id,
      at: r.at,
      action: r.action,
      // A deleted account keeps its id in the log; its email is gone with it.
      actor: r.actor_id ? { id: r.actor_id, email: r.actor_email ?? "(deleted)" } : null,
      target: r.target_id ? { id: r.target_id, email: r.target_email ?? "(deleted)" } : null,
      ip: r.ip,
      detail: JSON.parse(r.detail) as Record<string, unknown>,
    })),
  };
}

// ---------------------------------------------------------------- users

export const getUser = (id: string) => db().prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
export const getUserByEmail = (email: string) =>
  db().prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;

/** Emails that are admins whenever they have an account (`NEURALGTR_ADMIN_EMAILS`, comma-separated). */
export function adminEmails(): Set<string> {
  return new Set(
    (process.env.NEURALGTR_ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => normalizeEmail(e))
      .filter((e): e is string => !!e),
  );
}

const activeAdmins = () =>
  (db().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get() as { n: number }).n;

export interface CreateUserInput {
  email: unknown;
  name?: unknown;
  password?: unknown;
  role?: Role;
  invite?: unknown;
}

/**
 * Creates an account. Without a password (an admin adding someone) it gets an unusable hash
 * and the admin hands out a set-password link. The first account becomes an admin when
 * NEURALGTR_ADMIN_EMAILS is not set, so a fresh install always has one.
 */
export async function createUser(input: CreateUserInput, client: Client, actor?: string): Promise<UserRow> {
  const email = normalizeEmail(input.email);
  if (!email) throw new AccountError("Enter a valid email address.");
  const name = cleanName(input.name);
  let passwordHash = `!unset$${newToken()}`;
  if (input.password !== undefined) {
    const problem = passwordProblem(input.password, email);
    if (problem) throw new AccountError(problem);
    passwordHash = await hashPassword(input.password as string);
  }
  const now = Date.now();
  return transaction(() => {
    if (getUserByEmail(email)) throw new AccountError("An account with that email already exists.", 409);
    let invite: string | null = null;
    if (!actor) {
      const mode = getSettings().signup;
      if (mode === "closed") throw new AccountError("Sign-up is closed. Ask an admin for an account.", 403);
      if (mode === "invite") invite = claimInvite(input.invite);
    }
    const admins = adminEmails();
    const count = (db().prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    const role: Role = input.role ?? (admins.has(email) || (admins.size === 0 && count === 0) ? "admin" : "user");
    const id = newId("usr");
    db()
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at, password_changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, email, name, passwordHash, role, now, now, input.password !== undefined ? now : null);
    audit(actor ? "admin.user_create" : "account.signup", { actor: actor ?? id, target: id, ip: client.ip, detail: { role, ...(invite ? { invite } : {}) } });
    return getUser(id)!;
  });
}

function claimInvite(code: unknown): string {
  const c = typeof code === "string" ? code.trim().toUpperCase() : "";
  const row = c ? (db().prepare("SELECT * FROM invites WHERE code = ?").get(c) as InviteRow | undefined) : undefined;
  if (!row || row.revoked || (row.expires_at && row.expires_at < Date.now()) || row.uses >= row.max_uses) {
    throw new AccountError("Sign-up needs a valid invite code.", 403);
  }
  db().prepare("UPDATE invites SET uses = uses + 1 WHERE code = ?").run(c);
  return c;
}

export function updateProfile(userId: string, patch: { name?: unknown }) {
  if (patch.name !== undefined) {
    db().prepare("UPDATE users SET name = ?, updated_at = ? WHERE id = ?").run(cleanName(patch.name), Date.now(), userId);
  }
  return getUser(userId)!;
}

export async function changeEmail(userId: string, email: unknown, password: unknown, client: Client) {
  const user = getUser(userId)!;
  await requirePassword(user, password);
  const next = normalizeEmail(email);
  if (!next) throw new AccountError("Enter a valid email address.");
  if (next === user.email) return user;
  if (getUserByEmail(next)) throw new AccountError("An account with that email already exists.", 409);
  db().prepare("UPDATE users SET email = ?, updated_at = ? WHERE id = ?").run(next, Date.now(), userId);
  audit("account.email_change", { actor: userId, target: userId, ip: client.ip, detail: { from: user.email, to: next } });
  return getUser(userId)!;
}

/** Re-authentication for sensitive changes: throws 403 unless `password` is the account's password. */
export async function requirePassword(user: UserRow, password: unknown) {
  if (typeof password !== "string" || !(await verifyPassword(password, user.password_hash))) {
    throw new AccountError("That password is not right.", 403);
  }
}

/** Sets a new password and signs out every other device (the usual response to a password change). */
export async function changePassword(userId: string, current: unknown, next: unknown, client: Client, keepSession?: string) {
  const user = getUser(userId)!;
  await requirePassword(user, current);
  await setPassword(user, next);
  revokeSessions(userId, keepSession);
  audit("account.password_change", { actor: userId, target: userId, ip: client.ip });
}

async function setPassword(user: UserRow, password: unknown) {
  const problem = passwordProblem(password, user.email);
  if (problem) throw new AccountError(problem);
  const hash = await hashPassword(password as string);
  db().prepare("UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?").run(hash, Date.now(), Date.now(), user.id);
}

/** Deletes an account and everything tied to it (sessions, usage, resets cascade). The audit log keeps its id. */
export async function deleteOwnAccount(userId: string, password: unknown, client: Client) {
  const user = getUser(userId)!;
  await requirePassword(user, password);
  if (user.role === "admin" && user.status === "active" && activeAdmins() <= 1) {
    throw new AccountError("You are the only admin. Make someone else an admin first.", 409);
  }
  db().prepare("DELETE FROM users WHERE id = ?").run(userId);
  audit("account.delete", { actor: userId, target: userId, ip: client.ip, detail: { email: user.email } });
}

// ---------------------------------------------------------------- sign-in

export type SignInResult = { kind: "session"; token: string; user: UserRow } | { kind: "mfa"; token: string };

/**
 * Checks email + password. With two-step verification on, returns a short-lived challenge
 * token instead of a session; `completeMfa` turns it into one. The same error for an unknown
 * email and a wrong password, so sign-in doesn't reveal who has an account.
 */
export async function signIn(emailInput: unknown, password: unknown, client: Client): Promise<SignInResult> {
  const email = normalizeEmail(emailInput);
  const user = email ? getUserByEmail(email) : undefined;
  // Hash anyway for unknown emails, so the response time doesn't reveal them either.
  const ok = await verifyPassword(typeof password === "string" ? password : "", user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) {
    audit("auth.login_failed", { target: user?.id, ip: client.ip, detail: { email: email ?? String(emailInput).slice(0, 80) } });
    throw new AccountError("Wrong email or password.", 401);
  }
  assertCanSignIn(user, client, "password");
  if (needsRehash(user.password_hash)) {
    db().prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(password as string), user.id);
  }
  if (user.totp_secret) return { kind: "mfa", token: createSession(user.id, client, "mfa") };
  return { kind: "session", token: startSession(user, client, "password"), user };
}

/**
 * The account rules every sign-in method checks once it knows who is signing in: the account is
 * active, and on the admin console it is an admin. A password alone never opens the console where a
 * strong sign-in is required: that takes the two-step code (then `completeMfa`) or a passkey.
 */
export function assertCanSignIn(user: UserRow, client: Client, via: "password" | "passkey") {
  if (user.status !== "active") {
    audit("auth.login_blocked", { target: user.id, ip: client.ip });
    throw new AccountError(user.suspended_reason ? `This account is suspended: ${user.suspended_reason}` : "This account is suspended.", 403);
  }
  if (sessionSurface() === "admin" && user.role !== "admin") {
    audit("auth.login_blocked", { target: user.id, ip: client.ip, detail: { surface: "admin" } });
    throw new AccountError("This sign-in is for admins only.", 403);
  }
  if (via === "password" && sessionSurface() === "admin" && adminNeedsMfa() && !user.totp_secret) {
    audit("auth.login_blocked", { target: user.id, ip: client.ip, detail: { surface: "admin", reason: "no two-step sign-in" } });
    throw new AccountError(passkeyCount(user.id) ? "Sign in to the admin console with your passkey." : MFA_FIRST, 403);
  }
}

/** Sign-in methods that are more than a password: the admin console accepts only these (`adminHandler`). */
export const STRONG_METHODS = new Set(["totp", "recovery", "passkey"]);

const DUMMY_HASH = "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** A new signed-in session (after every check passed); `method` is how: password, totp, recovery or passkey. */
export function startSession(user: UserRow, client: Client, method: string): string {
  const token = createSession(user.id, client, "session", method);
  db().prepare("UPDATE users SET last_login_at = ?, last_seen_at = ? WHERE id = ?").run(Date.now(), Date.now(), user.id);
  audit("auth.login", { actor: user.id, target: user.id, ip: client.ip, detail: { method } });
  return token;
}

/** Second step of sign-in: a code from the authenticator app, or a recovery code. */
export function completeMfa(challenge: string, code: unknown, client: Client): { token: string; user: UserRow } {
  const row = db().prepare("SELECT * FROM sessions WHERE id = ? AND kind = 'mfa'").get(sha256(challenge)) as
    | { id: string; user_id: string; expires_at: number; attempts: number }
    | undefined;
  if (!row || row.expires_at < Date.now()) throw new AccountError("That sign-in expired. Start again.", 401);
  if (row.attempts >= 5) {
    db().prepare("DELETE FROM sessions WHERE id = ?").run(row.id);
    throw new AccountError("Too many wrong codes. Start again.", 429);
  }
  const user = getUser(row.user_id);
  if (!user || user.status !== "active" || !user.totp_secret) throw new AccountError("That sign-in expired. Start again.", 401);
  // Per account, across challenges and IPs: someone who has the password can't keep restarting
  // sign-in to guess codes (10 wrong codes in 15 minutes locks the second step for a while).
  if (recentFailures(user.id, "auth.mfa_failed", 15 * 60_000) >= MFA_FAILS_MAX) {
    db().prepare("DELETE FROM sessions WHERE id = ?").run(row.id);
    throw new AccountError("Too many wrong codes for this account. Try again in 15 minutes.", 429, 15 * 60_000);
  }
  const method = checkSecondFactor(user, code);
  if (!method) {
    db().prepare("UPDATE sessions SET attempts = attempts + 1 WHERE id = ?").run(row.id);
    audit("auth.mfa_failed", { target: user.id, ip: client.ip });
    throw new AccountError("That code is not right.", 401);
  }
  db().prepare("DELETE FROM sessions WHERE id = ?").run(row.id);
  return { token: startSession(user, client, method), user };
}

const MFA_FAILS_MAX = 10;

/** How many `action` entries the audit log has for an account within the last `windowMs`. */
export function recentFailures(userId: string, action: string, windowMs: number): number {
  return (
    db().prepare("SELECT COUNT(*) AS n FROM audit WHERE target_id = ? AND action = ? AND at > ?").get(userId, action, Date.now() - windowMs) as {
      n: number;
    }
  ).n;
}

/** "totp" or "recovery" when the code is good (and uses it up), else null. */
function checkSecondFactor(user: UserRow, code: unknown): string | null {
  if (typeof code !== "string" || !user.totp_secret) return null;
  const step = verifyTotp(user.totp_secret, code);
  if (step !== null && step > user.totp_last_step) {
    db().prepare("UPDATE users SET totp_last_step = ? WHERE id = ?").run(step, user.id);
    return "totp";
  }
  const hashes = JSON.parse(user.recovery_codes) as string[];
  const h = sha256(normalizeRecoveryCode(code));
  if (normalizeRecoveryCode(code).length === 12 && hashes.includes(h)) {
    db().prepare("UPDATE users SET recovery_codes = ? WHERE id = ?").run(JSON.stringify(hashes.filter((x) => x !== h)), user.id);
    return "recovery";
  }
  return null;
}

// ---------------------------------------------------------------- sessions

function createSession(userId: string, client: Client, kind: "session" | "mfa", method = ""): string {
  const token = newToken();
  const now = Date.now();
  const where = sessionSurface();
  const expires = now + (kind === "mfa" ? MFA_MINUTES * 60_000 : where === "admin" ? ADMIN_IDLE_MS : SESSION_DAYS * DAY_MS);
  db()
    .prepare(
      "INSERT INTO sessions (id, user_id, kind, surface, created_at, last_seen_at, expires_at, ip, user_agent, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(sha256(token), userId, kind, where, now, now, expires, client.ip, client.userAgent.slice(0, 300), method);
  return token;
}

/**
 * The signed-in user for a session cookie, or null. Only sessions of this process's surface
 * count: a product session is not an admin console session, and the other way round. Sessions
 * slide: each visit (at most every 5 minutes) pushes the expiry out, 30 days for the product and
 * an hour for the admin console (capped at 12 hours after sign-in, and only while still an admin).
 */
export function userForSession(token: string | undefined, client?: Client): { user: UserRow; sessionId: string; method: string } | null {
  if (!token) return null;
  const id = sha256(token);
  const where = sessionSurface();
  const row = db().prepare("SELECT * FROM sessions WHERE id = ? AND kind = 'session' AND surface = ?").get(id, where) as
    | { user_id: string; created_at: number; expires_at: number; last_seen_at: number; method: string }
    | undefined;
  const now = Date.now();
  if (!row) return null;
  const cap = where === "admin" ? row.created_at + ADMIN_MAX_MS : Infinity;
  if (row.expires_at < now || cap < now) {
    db().prepare("DELETE FROM sessions WHERE id = ?").run(id);
    return null;
  }
  const user = getUser(row.user_id);
  if (!user || user.status !== "active") return null;
  if (where === "admin" && user.role !== "admin") return null;
  if (now - row.last_seen_at > 5 * 60_000) {
    const expires = Math.min(cap, now + (where === "admin" ? ADMIN_IDLE_MS : SESSION_DAYS * DAY_MS));
    db()
      .prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ?, ip = COALESCE(NULLIF(?, ''), ip) WHERE id = ?")
      .run(now, expires, client?.ip ?? "", id);
    db().prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(now, user.id);
  }
  return { user, sessionId: id, method: row.method };
}

export function endSession(token: string | undefined) {
  if (token) db().prepare("DELETE FROM sessions WHERE id = ?").run(sha256(token));
}

export function listSessions(userId: string, currentId?: string): DeviceSession[] {
  const rows = db()
    .prepare("SELECT * FROM sessions WHERE user_id = ? AND kind = 'session' AND expires_at > ? ORDER BY last_seen_at DESC")
    .all(userId, Date.now()) as {
    id: string;
    surface: "app" | "admin";
    created_at: number;
    last_seen_at: number;
    expires_at: number;
    ip: string;
    user_agent: string;
    method: string;
  }[];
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
export function revokeSessions(userId: string, keep?: string): number {
  return Number(db().prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(userId, keep ?? "").changes);
}

export function revokeSession(userId: string, sessionId: string): boolean {
  return Number(db().prepare("DELETE FROM sessions WHERE user_id = ? AND id = ?").run(userId, sessionId).changes) > 0;
}

// ---------------------------------------------------------------- two-step verification

/** Starts authenticator setup. Needs the password, so a borrowed session can't lock the owner out with its own app. */
export async function beginTotpSetup(userId: string, password: unknown): Promise<{ secret: string; uri: string }> {
  const user = getUser(userId)!;
  if (user.totp_secret) throw new AccountError("Two-step verification is already on.", 409);
  await requirePassword(user, password);
  const secret = newTotpSecret();
  db().prepare("UPDATE users SET totp_pending = ? WHERE id = ?").run(secret, userId);
  return { secret, uri: otpauthUri(secret, user.email) };
}

/** Turns two-step verification on once the user proves their app has the secret. Returns recovery codes (shown once). */
export function enableTotp(userId: string, code: unknown, client: Client): string[] {
  const user = getUser(userId)!;
  if (!user.totp_pending) throw new AccountError("Start the setup again.", 409);
  const step = typeof code === "string" ? verifyTotp(user.totp_pending, code) : null;
  if (step === null) throw new AccountError("That code is not right. Check the time on your phone and try again.");
  const codes = newRecoveryCodes();
  db()
    .prepare("UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ?, recovery_codes = ?, updated_at = ? WHERE id = ?")
    .run(step, JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))), Date.now(), userId);
  audit("account.2fa_enable", { actor: userId, target: userId, ip: client.ip });
  return codes;
}

export async function disableTotp(userId: string, password: unknown, client: Client) {
  const user = getUser(userId)!;
  await requirePassword(user, password);
  clearTotp(userId);
  audit("account.2fa_disable", { actor: userId, target: userId, ip: client.ip });
}

const clearTotp = (userId: string) =>
  db().prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL, recovery_codes = '[]', updated_at = ? WHERE id = ?").run(Date.now(), userId);

export async function regenerateRecoveryCodes(userId: string, password: unknown, client: Client): Promise<string[]> {
  const user = getUser(userId)!;
  await requirePassword(user, password);
  if (!user.totp_secret) throw new AccountError("Turn on two-step verification first.", 409);
  const codes = newRecoveryCodes();
  db().prepare("UPDATE users SET recovery_codes = ? WHERE id = ?").run(JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))), userId);
  audit("account.recovery_codes", { actor: userId, target: userId, ip: client.ip });
  return codes;
}

export const recoveryCodesLeft = (u: UserRow) => (JSON.parse(u.recovery_codes) as string[]).length;

// ---------------------------------------------------------------- password reset links

/** A one-time link (24 h) to set a password. There is no email sending yet, so an admin hands it out. */
export function createResetToken(userId: string, actor: string, client: Client): { token: string; expiresAt: number } {
  const token = newToken();
  const expiresAt = Date.now() + RESET_HOURS * 60 * 60_000;
  db().prepare("DELETE FROM password_resets WHERE user_id = ?").run(userId);
  db()
    .prepare("INSERT INTO password_resets (id, user_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(sha256(token), userId, actor, Date.now(), expiresAt);
  audit("admin.reset_link", { actor, target: userId, ip: client.ip });
  return { token, expiresAt };
}

export function resetTokenUser(token: unknown): UserRow | null {
  if (typeof token !== "string") return null;
  const row = db().prepare("SELECT * FROM password_resets WHERE id = ?").get(sha256(token)) as
    | { user_id: string; expires_at: number; used_at: number | null }
    | undefined;
  if (!row || row.used_at || row.expires_at < Date.now()) return null;
  return getUser(row.user_id) ?? null;
}

/** Uses a reset link: new password, every device signed out. The user then signs in normally. */
export async function resetPassword(token: unknown, password: unknown, client: Client) {
  const user = resetTokenUser(token);
  if (!user) throw new AccountError("This link has expired or was already used. Ask an admin for a new one.", 410);
  await setPassword(user, password);
  db().prepare("UPDATE password_resets SET used_at = ? WHERE id = ?").run(Date.now(), sha256(token as string));
  revokeSessions(user.id);
  audit("account.password_reset", { actor: user.id, target: user.id, ip: client.ip });
}

// ---------------------------------------------------------------- invites

interface InviteRow {
  code: string;
  note: string;
  created_by: string | null;
  created_at: number;
  expires_at: number | null;
  max_uses: number;
  uses: number;
  revoked: number;
}

export function createInvite(actor: string, opts: { note?: unknown; maxUses?: unknown; days?: unknown }, client: Client): Invite {
  const maxUses = Math.round(Number(opts.maxUses ?? 1));
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 10_000) throw new AccountError("Uses must be 1-10000.");
  const days = opts.days === null || opts.days === undefined || opts.days === "" ? null : Number(opts.days);
  if (days !== null && (!Number.isFinite(days) || days <= 0 || days > 3650)) throw new AccountError("Expiry must be 1-3650 days, or empty.");
  const code = newInviteCode();
  db()
    .prepare("INSERT INTO invites (code, note, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?)")
    .run(code, String(opts.note ?? "").trim().slice(0, 200), actor, Date.now(), days ? Date.now() + days * DAY_MS : null, maxUses);
  audit("admin.invite_create", { actor, ip: client.ip, detail: { code, maxUses, days } });
  return listInvites().find((i) => i.code === code)!;
}

export function listInvites(): Invite[] {
  const rows = db()
    .prepare("SELECT i.*, u.email AS creator FROM invites i LEFT JOIN users u ON u.id = i.created_by ORDER BY i.created_at DESC")
    .all() as unknown as (InviteRow & { creator: string | null })[];
  return rows.map((r) => ({
    code: r.code,
    note: r.note,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    maxUses: r.max_uses,
    uses: r.uses,
    revoked: !!r.revoked,
    createdBy: r.creator,
  }));
}

export function revokeInvite(code: string, actor: string, client: Client): boolean {
  const changed = Number(db().prepare("UPDATE invites SET revoked = 1 WHERE code = ?").run(code).changes) > 0;
  if (changed) audit("admin.invite_revoke", { actor, ip: client.ip, detail: { code } });
  return changed;
}

// ---------------------------------------------------------------- usage

/** The daily request limit for a user: their own, else the site default (null = unlimited). Admins have none. */
export function limitFor(user: UserRow): number | null {
  if (user.role === "admin") return null;
  return user.daily_limit ?? getSettings().dailyLimit;
}

export function requestsToday(userId: string): number {
  return (db().prepare("SELECT COALESCE(SUM(requests), 0) AS n FROM usage WHERE user_id = ? AND day = ?").get(userId, utcDay()) as { n: number }).n;
}

/** Counts one model request, before it runs (so stopped replies count too). */
export function recordRequest(userId: string, model: string) {
  db()
    .prepare(
      `INSERT INTO usage (user_id, day, model, requests) VALUES (?, ?, ?, 1)
       ON CONFLICT(user_id, day, model) DO UPDATE SET requests = requests + 1`,
    )
    .run(userId, utcDay(), model.slice(0, 120));
}

/** Adds the token counts the model server reported at the end of a reply. */
export function recordTokens(userId: string, model: string, prompt: number, completion: number) {
  db()
    .prepare(
      `INSERT INTO usage (user_id, day, model, prompt_tokens, completion_tokens) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, day, model) DO UPDATE SET prompt_tokens = prompt_tokens + excluded.prompt_tokens,
         completion_tokens = completion_tokens + excluded.completion_tokens`,
    )
    .run(userId, utcDay(), model.slice(0, 120), Math.max(0, prompt | 0), Math.max(0, completion | 0));
}

export function usageSummary(user: UserRow, days = 30): UsageSummary {
  const since = utcDay(Date.now() - (days - 1) * DAY_MS);
  const rows = db()
    .prepare(
      `SELECT day, SUM(requests) AS requests, SUM(prompt_tokens) AS p, SUM(completion_tokens) AS c
       FROM usage WHERE user_id = ? AND day >= ? GROUP BY day`,
    )
    .all(user.id, since) as { day: string; requests: number; p: number; c: number }[];
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const list: UsageDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = utcDay(Date.now() - i * DAY_MS);
    const r = byDay.get(day);
    list.push({ day, requests: r?.requests ?? 0, promptTokens: r?.p ?? 0, completionTokens: r?.c ?? 0 });
  }
  const t = db()
    .prepare("SELECT COALESCE(SUM(requests),0) AS r, COALESCE(SUM(prompt_tokens),0) AS p, COALESCE(SUM(completion_tokens),0) AS c FROM usage WHERE user_id = ?")
    .get(user.id) as { r: number; p: number; c: number };
  return {
    today: list.at(-1)!.requests,
    limit: limitFor(user),
    days: list,
    totals: { requests: t.r, promptTokens: t.p, completionTokens: t.c },
  };
}

// ---------------------------------------------------------------- admin actions on users

export interface AdminPatch {
  role?: unknown;
  status?: unknown;
  reason?: unknown;
  name?: unknown;
  email?: unknown;
  dailyLimit?: unknown;
  disable2fa?: unknown;
}

/** Applies an admin's edit to an account. Keeps at least one active admin, and logs every change. */
export function adminUpdateUser(targetId: string, patch: AdminPatch, actor: string, client: Client): UserRow {
  return transaction(() => {
    const user = getUser(targetId);
    if (!user) throw new AccountError("No such account.", 404);
    const changes: Record<string, unknown> = {};
    const losesAdmin =
      user.role === "admin" && user.status === "active" && (patch.role === "user" || patch.status === "suspended");
    if (losesAdmin && activeAdmins() <= 1) throw new AccountError("That is the only active admin. Make someone else an admin first.", 409);

    if (patch.role !== undefined && patch.role !== user.role) {
      if (patch.role !== "user" && patch.role !== "admin") throw new AccountError("Unknown role.");
      db().prepare("UPDATE users SET role = ? WHERE id = ?").run(patch.role, targetId);
      changes.role = patch.role;
    }
    if (patch.status !== undefined && patch.status !== user.status) {
      if (patch.status !== "active" && patch.status !== "suspended") throw new AccountError("Unknown status.");
      const reason = patch.status === "suspended" ? String(patch.reason ?? "").trim().slice(0, 300) : "";
      db().prepare("UPDATE users SET status = ?, suspended_reason = ? WHERE id = ?").run(patch.status, reason, targetId);
      if (patch.status === "suspended") revokeSessions(targetId);
      changes.status = patch.status;
      if (reason) changes.reason = reason;
    }
    if (patch.name !== undefined) {
      db().prepare("UPDATE users SET name = ? WHERE id = ?").run(cleanName(patch.name), targetId);
      changes.name = cleanName(patch.name);
    }
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email);
      if (!email) throw new AccountError("Enter a valid email address.");
      if (email !== user.email) {
        if (getUserByEmail(email)) throw new AccountError("An account with that email already exists.", 409);
        db().prepare("UPDATE users SET email = ? WHERE id = ?").run(email, targetId);
        changes.email = email;
      }
    }
    if (patch.dailyLimit !== undefined) {
      const limit = cleanLimit(patch.dailyLimit);
      db().prepare("UPDATE users SET daily_limit = ? WHERE id = ?").run(limit, targetId);
      changes.dailyLimit = limit;
    }
    if (patch.disable2fa === true && user.totp_secret) {
      clearTotp(targetId);
      changes.twoFactor = false;
    }
    if (Object.keys(changes).length) {
      db().prepare("UPDATE users SET updated_at = ? WHERE id = ?").run(Date.now(), targetId);
      audit("admin.user_update", { actor, target: targetId, ip: client.ip, detail: changes });
    }
    return getUser(targetId)!;
  });
}

export function adminDeleteUser(targetId: string, actor: string, client: Client) {
  transaction(() => {
    const user = getUser(targetId);
    if (!user) throw new AccountError("No such account.", 404);
    if (user.role === "admin" && user.status === "active" && activeAdmins() <= 1) {
      throw new AccountError("That is the only active admin.", 409);
    }
    db().prepare("DELETE FROM users WHERE id = ?").run(targetId);
    audit("admin.user_delete", { actor, target: targetId, ip: client.ip, detail: { email: user.email } });
  });
}

/** Drops expired sessions and used/expired reset links (run now and then; cheap). */
export function sweepExpired() {
  const now = Date.now();
  db().prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  db().prepare("DELETE FROM auth_challenges WHERE expires_at < ?").run(now);
  db().prepare("DELETE FROM password_resets WHERE expires_at < ? OR used_at IS NOT NULL").run(now - DAY_MS);
}
