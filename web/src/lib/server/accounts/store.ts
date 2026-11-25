import "server-only";

import type {
  AdminSettings,
  AuditEntry,
  DeviceSession,
  Invite,
  PublicUser,
  Role,
  SecurityEvent,
  SignupMode,
  UsageDay,
  UsageSummary,
  UserStatus,
} from "@/lib/accounts/types";
import { parseStaffRole, type StaffRole } from "@/lib/accounts/permissions";
import { deviceName } from "@/lib/accounts/client";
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

import { BREACHED, breachCount } from "./breach";
import { all, count, get, run, transaction } from "./db";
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

/** Product sessions end after 30 days without use (idle), and 90 days after sign-in at the latest (absolute). */
export const SESSION_DAYS = 30;
export const SESSION_MAX_DAYS = 90;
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
  /** Set for staff (role 'admin'); NULL on an admin copied from before staff roles = full admin. */
  staff_role: StaffRole | null;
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
  /** How many passkeys the account has (counted by `USER_SELECT`). */
  passkey_count?: number;
}

export interface Client {
  ip: string;
  userAgent: string;
}

/** The staff role of an account, or null when it is not staff. */
export const staffRoleOf = (u: Pick<UserRow, "role" | "staff_role">): StaffRole | null =>
  u.role === "admin" ? (u.staff_role ?? "admin") : null;

export const toPublic = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  staffRole: staffRoleOf(u),
  status: u.status,
  twoFactor: !!u.totp_secret,
  passkeys: u.passkey_count ?? 0,
  createdAt: u.created_at,
});

/** A user row with its passkey count, so `toPublic` needs no second query. */
export const USER_SELECT = "SELECT u.*, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count FROM users u";

export const passkeyCount = (userId: string) => count("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?", userId);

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

export async function getSettings(): Promise<AdminSettings> {
  const rows = await all<{ key: string; value: string }>("SELECT key, value FROM settings");
  const out: AdminSettings = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows) if (key in out) (out as unknown as Record<string, unknown>)[key] = JSON.parse(value);
  return out;
}

export async function updateSettings(patch: Partial<AdminSettings>): Promise<AdminSettings> {
  const next = { ...(await getSettings()) };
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
  await transaction(async () => {
    for (const [k, v] of Object.entries(next)) {
      await run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", k, JSON.stringify(v));
    }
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

export async function audit(action: string, opts: { actor?: string | null; target?: string | null; ip?: string; detail?: object } = {}) {
  await run(
    "INSERT INTO audit (at, actor_id, target_id, action, ip, detail) VALUES (?, ?, ?, ?, ?, ?)",
    Date.now(),
    opts.actor ?? null,
    opts.target ?? null,
    action,
    opts.ip ?? "",
    JSON.stringify(opts.detail ?? {}),
  );
}

/**
 * The audit log, newest first. `target`: entries by or about an account; `actor`: entries done by
 * an account (its id or email); `action`: a prefix such as `auth.` or `admin.user_update`.
 */
export async function auditEntries(
  opts: { target?: string; actor?: string; action?: string; limit?: number; offset?: number } = {},
): Promise<{
  items: AuditEntry[];
  total: number;
}> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.target) {
    where.push("(a.target_id = ? OR a.actor_id = ?)");
    args.push(opts.target, opts.target);
  }
  if (opts.actor?.trim()) {
    const who = opts.actor.trim();
    where.push("(a.actor_id = ? OR ua.email = ?)");
    args.push(who, normalizeEmail(who) ?? who);
  }
  if (opts.action) {
    where.push("a.action LIKE ? ESCAPE '\\'");
    args.push(`${opts.action.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = await count(`SELECT COUNT(*) AS n FROM audit a LEFT JOIN users ua ON ua.id = a.actor_id ${w}`, ...args);
  const rows = await all<{
    id: number;
    at: number;
    action: string;
    actor_id: string | null;
    actor_email: string | null;
    target_id: string | null;
    target_email: string | null;
    ip: string;
    detail: string;
  }>(
    `SELECT a.*, ua.email AS actor_email, ut.email AS target_email FROM audit a
     LEFT JOIN users ua ON ua.id = a.actor_id LEFT JOIN users ut ON ut.id = a.target_id
     ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    ...args,
    opts.limit ?? 50,
    opts.offset ?? 0,
  );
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

/**
 * The account's own security activity, newest first (Account -> Security -> Recent activity):
 * sign-ins and failed ones, new devices, and changes to the account, including those staff made
 * (shown as "by staff", without who). Only entries about this account.
 */
export async function securityActivity(userId: string, limit = 50): Promise<SecurityEvent[]> {
  const rows = await all<{ id: number; at: number; action: string; actor_id: string | null; ip: string; detail: string }>(
    `SELECT id, at, action, actor_id, ip, detail FROM audit
     WHERE target_id = ? AND (action LIKE 'auth.%' OR action LIKE 'account.%' OR action LIKE 'admin.%')
     ORDER BY id DESC LIMIT ?`,
    userId,
    Math.min(Math.max(1, limit), 200),
  );
  return rows.map((r) => {
    const d = JSON.parse(r.detail) as Record<string, unknown>;
    return {
      id: r.id,
      at: r.at,
      action: r.action,
      ip: r.ip,
      ...(typeof d.device === "string" ? { device: d.device } : {}),
      ...(typeof d.method === "string" ? { method: d.method } : {}),
      ...(d.newDevice === true ? { newDevice: true } : {}),
      byStaff: !!r.actor_id && r.actor_id !== userId,
    };
  });
}

// ---------------------------------------------------------------- users

export const getUser = (id: string) => get<UserRow>(`${USER_SELECT} WHERE u.id = ?`, id);
export const getUserByEmail = (email: string) => get<UserRow>(`${USER_SELECT} WHERE u.email = ?`, email);

/** Emails that are admins whenever they have an account (`NEURALGTR_ADMIN_EMAILS`, comma-separated). */
export function adminEmails(): Set<string> {
  return new Set(
    (process.env.NEURALGTR_ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => normalizeEmail(e))
      .filter((e): e is string => !!e),
  );
}

/** Active full admins: the console must always keep one, so staff can still be managed. */
const FULL_ADMIN = "role = 'admin' AND COALESCE(staff_role, 'admin') = 'admin'";
const activeAdmins = () => count(`SELECT COUNT(*) AS n FROM users WHERE ${FULL_ADMIN} AND status = 'active'`);
const isActiveFullAdmin = (u: UserRow) => staffRoleOf(u) === "admin" && u.status === "active";

export interface CreateUserInput {
  email: unknown;
  name?: unknown;
  password?: unknown;
  role?: Role;
  /** For staff: how much they may do in the console (default: viewer when an admin adds them). */
  staffRole?: StaffRole;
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
    await checkNewPassword(input.password, email);
    passwordHash = await hashPassword(input.password as string);
  }
  const now = Date.now();
  try {
    return await transaction(async () => {
      // One sign-up at a time: the first-account-is-admin rule and invite counts read, then write.
      await run("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
      if (await getUserByEmail(email)) throw new AccountError("An account with that email already exists.", 409);
      let invite: string | null = null;
      if (!actor) {
        const mode = (await getSettings()).signup;
        if (mode === "closed") throw new AccountError("Sign-up is closed. Ask an admin for an account.", 403);
        if (mode === "invite") invite = await claimInvite(input.invite);
      }
      const admins = adminEmails();
      const users = await count("SELECT COUNT(*) AS n FROM users");
      const role: Role = input.role ?? (admins.has(email) || (admins.size === 0 && users === 0) ? "admin" : "user");
      // The first account and NEURALGTR_ADMIN_EMAILS are full admins; staff an admin adds get what they chose.
      const staffRole: StaffRole | null = role === "admin" ? (input.staffRole ?? (input.role ? "viewer" : "admin")) : null;
      const id = newId("usr");
      await run(
        `INSERT INTO users (id, email, name, password_hash, role, staff_role, created_at, updated_at, password_changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        email,
        name,
        passwordHash,
        role,
        staffRole,
        now,
        now,
        input.password !== undefined ? now : null,
      );
      await audit(actor ? "admin.user_create" : "account.signup", {
        actor: actor ?? id,
        target: id,
        ip: client.ip,
        detail: { role, ...(staffRole ? { staffRole } : {}), ...(invite ? { invite } : {}) },
      });
      return (await getUser(id))!;
    });
  } catch (e) {
    throw uniqueEmail(e);
  }
}

/** Postgres' unique-violation (two requests for the same email at once) as the usual 409. */
function uniqueEmail(e: unknown): unknown {
  return (e as { code?: string })?.code === "23505" ? new AccountError("An account with that email already exists.", 409) : e;
}

async function claimInvite(code: unknown): Promise<string> {
  const c = typeof code === "string" ? code.trim().toUpperCase() : "";
  const row = c ? await get<InviteRow>("SELECT * FROM invites WHERE code = ? FOR UPDATE", c) : undefined;
  if (!row || row.revoked || (row.expires_at && row.expires_at < Date.now()) || row.uses >= row.max_uses) {
    throw new AccountError("Sign-up needs a valid invite code.", 403);
  }
  await run("UPDATE invites SET uses = uses + 1 WHERE code = ?", c);
  return c;
}

export async function updateProfile(userId: string, patch: { name?: unknown }) {
  if (patch.name !== undefined) {
    await run("UPDATE users SET name = ?, updated_at = ? WHERE id = ?", cleanName(patch.name), Date.now(), userId);
  }
  return (await getUser(userId))!;
}

/**
 * Changes the sign-in email. Like a password change it signs out every other device and gives this
 * one a new session token (`token`, undefined when nothing changed or there is no current session).
 */
export async function changeEmail(
  userId: string,
  email: unknown,
  password: unknown,
  client: Client,
  keepSession?: string,
): Promise<{ user: UserRow; token?: string }> {
  const user = (await getUser(userId))!;
  await requirePassword(user, password);
  const next = normalizeEmail(email);
  if (!next) throw new AccountError("Enter a valid email address.");
  if (next === user.email) return { user };
  if (await getUserByEmail(next)) throw new AccountError("An account with that email already exists.", 409);
  await run("UPDATE users SET email = ?, updated_at = ? WHERE id = ?", next, Date.now(), userId).catch((e) => {
    throw uniqueEmail(e);
  });
  await audit("account.email_change", { actor: userId, target: userId, ip: client.ip, detail: { from: user.email, to: next } });
  const token = await secureSessions(userId, keepSession);
  return { user: (await getUser(userId))!, token };
}

/** Re-authentication for sensitive changes: throws 403 unless `password` is the account's password. */
export async function requirePassword(user: UserRow, password: unknown) {
  if (typeof password !== "string" || !(await verifyPassword(password, user.password_hash))) {
    throw new AccountError("That password is not right.", 403);
  }
}

/**
 * Sets a new password, signs out every other device and rotates this device's session token (the
 * usual response to a password change). Returns the new token for this device's cookie.
 */
export async function changePassword(
  userId: string,
  current: unknown,
  next: unknown,
  client: Client,
  keepSession?: string,
): Promise<string | undefined> {
  const user = (await getUser(userId))!;
  await requirePassword(user, current);
  await checkNewPassword(next, user.email);
  await setPassword(user, next);
  const token = await secureSessions(userId, keepSession);
  await audit("account.password_change", { actor: userId, target: userId, ip: client.ip });
  return token;
}

/**
 * The rules for a new password: passwordProblem (length, common, not the email), then the
 * breached-password check (breach.ts), which is skipped when it is off or can't be reached.
 */
export async function checkNewPassword(password: unknown, email: string) {
  const problem = passwordProblem(password, email);
  if (problem) throw new AccountError(problem);
  if (((await breachCount(password as string)) ?? 0) > 0) throw new AccountError(BREACHED);
}

/** Stores a new password hash. Callers check it with checkNewPassword first. */
async function setPassword(user: UserRow, password: unknown) {
  const hash = await hashPassword(password as string);
  await run("UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?", hash, Date.now(), Date.now(), user.id);
}

/** Deletes an account and everything tied to it (sessions, usage, resets cascade). The audit log keeps its id. */
export async function deleteOwnAccount(userId: string, password: unknown, client: Client) {
  const user = (await getUser(userId))!;
  await requirePassword(user, password);
  if (isActiveFullAdmin(user) && (await activeAdmins()) <= 1) {
    throw new AccountError("You are the only admin. Make someone else an admin first.", 409);
  }
  await run("DELETE FROM users WHERE id = ?", userId);
  await audit("account.delete", { actor: userId, target: userId, ip: client.ip, detail: { email: user.email } });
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
  const user = email ? await getUserByEmail(email) : undefined;
  // Hash anyway for unknown emails, so the response time doesn't reveal them either.
  const ok = await verifyPassword(typeof password === "string" ? password : "", user?.password_hash ?? DUMMY_HASH);
  // Per account, across IPs and restarts (the in-memory limits in the route reset with the process):
  // 20 wrong passwords in 15 minutes pause password sign-in for that account. A passkey still works.
  if (user && (await recentFailures(user.id, "auth.login_failed", 15 * 60_000)) >= LOGIN_FAILS_MAX) {
    throw new AccountError("Too many attempts. Try again in 15 minutes.", 429, 15 * 60_000);
  }
  if (!user || !ok) {
    await audit("auth.login_failed", { target: user?.id, ip: client.ip, detail: { email: email ?? String(emailInput).slice(0, 80) } });
    throw new AccountError("Wrong email or password.", 401);
  }
  await assertCanSignIn(user, client, "password");
  if (needsRehash(user.password_hash)) {
    await run("UPDATE users SET password_hash = ? WHERE id = ?", await hashPassword(password as string), user.id);
  }
  if (user.totp_secret) return { kind: "mfa", token: await createSession(user.id, client, "mfa") };
  return { kind: "session", token: await startSession(user, client, "password"), user };
}

/**
 * The account rules every sign-in method checks once it knows who is signing in: the account is
 * active, and on the admin console it is an admin. A password alone never opens the console where a
 * strong sign-in is required: that takes the two-step code (then `completeMfa`) or a passkey.
 */
export async function assertCanSignIn(user: UserRow, client: Client, via: "password" | "passkey") {
  if (user.status !== "active") {
    await audit("auth.login_blocked", { target: user.id, ip: client.ip });
    throw new AccountError(user.suspended_reason ? `This account is suspended: ${user.suspended_reason}` : "This account is suspended.", 403);
  }
  if (sessionSurface() === "admin" && user.role !== "admin") {
    await audit("auth.login_blocked", { target: user.id, ip: client.ip, detail: { surface: "admin" } });
    throw new AccountError("This sign-in is for admins only.", 403);
  }
  if (via === "password" && sessionSurface() === "admin" && adminNeedsMfa() && !user.totp_secret) {
    await audit("auth.login_blocked", { target: user.id, ip: client.ip, detail: { surface: "admin", reason: "no two-step sign-in" } });
    throw new AccountError((await passkeyCount(user.id)) ? "Sign in to the admin console with your passkey." : MFA_FIRST, 403);
  }
}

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
  if (!row || row.expires_at < Date.now()) throw new AccountError("That sign-in expired. Start again.", 401);
  if (row.attempts >= 5) {
    await run("DELETE FROM sessions WHERE id = ?", row.id);
    throw new AccountError("Too many wrong codes. Start again.", 429);
  }
  const user = await getUser(row.user_id);
  if (!user || user.status !== "active" || !user.totp_secret) throw new AccountError("That sign-in expired. Start again.", 401);
  // Per account, across challenges and IPs: someone who has the password can't keep restarting
  // sign-in to guess codes (10 wrong codes in 15 minutes locks the second step for a while).
  if ((await recentFailures(user.id, "auth.mfa_failed", 15 * 60_000)) >= MFA_FAILS_MAX) {
    await run("DELETE FROM sessions WHERE id = ?", row.id);
    throw new AccountError("Too many wrong codes for this account. Try again in 15 minutes.", 429, 15 * 60_000);
  }
  const method = await checkSecondFactor(user, code);
  if (!method) {
    await run("UPDATE sessions SET attempts = attempts + 1 WHERE id = ?", row.id);
    await audit("auth.mfa_failed", { target: user.id, ip: client.ip });
    throw new AccountError("That code is not right.", 401);
  }
  // Deleting the challenge is what claims it: of two requests with the same good code, one gets the session.
  if (!(await run("DELETE FROM sessions WHERE id = ?", row.id))) throw new AccountError("That sign-in expired. Start again.", 401);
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
  const step = verifyTotp(user.totp_secret, code);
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

// ---------------------------------------------------------------- sessions

async function createSession(userId: string, client: Client, kind: "session" | "mfa", method = ""): Promise<string> {
  const token = newToken();
  const now = Date.now();
  const where = sessionSurface();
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
  const where = sessionSurface();
  const row = await get<{ user_id: string; created_at: number; expires_at: number; last_seen_at: number; method: string }>(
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
    await run("UPDATE sessions SET last_seen_at = ?, expires_at = ?, ip = COALESCE(NULLIF(?, ''), ip) WHERE id = ?", now, expires, client?.ip ?? "", id);
    await run("UPDATE users SET last_seen_at = ? WHERE id = ?", now, user.id);
  }
  return { user, sessionId: id, method: row.method };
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

export async function revokeSession(userId: string, sessionId: string): Promise<boolean> {
  return (await run("DELETE FROM sessions WHERE user_id = ? AND id = ?", userId, sessionId)) > 0;
}

// ---------------------------------------------------------------- two-step verification

/** Starts authenticator setup. Needs the password, so a borrowed session can't lock the owner out with its own app. */
export async function beginTotpSetup(userId: string, password: unknown): Promise<{ secret: string; uri: string }> {
  const user = (await getUser(userId))!;
  if (user.totp_secret) throw new AccountError("Two-step verification is already on.", 409);
  await requirePassword(user, password);
  const secret = newTotpSecret();
  await run("UPDATE users SET totp_pending = ? WHERE id = ?", secret, userId);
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
  if (!user.totp_pending) throw new AccountError("Start the setup again.", 409);
  const step = typeof code === "string" ? verifyTotp(user.totp_pending, code) : null;
  if (step === null) throw new AccountError("That code is not right. Check the time on your phone and try again.");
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
  await requirePassword(user, password);
  await clearTotp(userId);
  await audit("account.2fa_disable", { actor: userId, target: userId, ip: client.ip });
  return secureSessions(userId, keepSession);
}

const clearTotp = (userId: string) =>
  run("UPDATE users SET totp_secret = NULL, totp_pending = NULL, recovery_codes = '[]', updated_at = ? WHERE id = ?", Date.now(), userId);

export async function regenerateRecoveryCodes(userId: string, password: unknown, client: Client): Promise<string[]> {
  const user = (await getUser(userId))!;
  await requirePassword(user, password);
  if (!user.totp_secret) throw new AccountError("Turn on two-step verification first.", 409);
  const codes = newRecoveryCodes();
  await run("UPDATE users SET recovery_codes = ? WHERE id = ?", JSON.stringify(codes.map((c) => sha256(normalizeRecoveryCode(c)))), userId);
  await audit("account.recovery_codes", { actor: userId, target: userId, ip: client.ip });
  return codes;
}

export const recoveryCodesLeft = (u: UserRow) => (JSON.parse(u.recovery_codes) as string[]).length;

// ---------------------------------------------------------------- password reset links

/** A one-time link (24 h) to set a password. There is no email sending yet, so an admin hands it out. */
export async function createResetToken(userId: string, actor: string, client: Client): Promise<{ token: string; expiresAt: number }> {
  const token = newToken();
  const expiresAt = Date.now() + RESET_HOURS * 60 * 60_000;
  await transaction(async () => {
    await run("DELETE FROM password_resets WHERE user_id = ?", userId);
    await run(
      "INSERT INTO password_resets (id, user_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
      sha256(token),
      userId,
      actor,
      Date.now(),
      expiresAt,
    );
  });
  await audit("admin.reset_link", { actor, target: userId, ip: client.ip });
  return { token, expiresAt };
}

export async function resetTokenUser(token: unknown): Promise<UserRow | null> {
  if (typeof token !== "string") return null;
  const row = await get<{ user_id: string; expires_at: number; used_at: number | null }>("SELECT * FROM password_resets WHERE id = ?", sha256(token));
  if (!row || row.used_at || row.expires_at < Date.now()) return null;
  return (await getUser(row.user_id)) ?? null;
}

/** Uses a reset link: new password, every device signed out. The user then signs in normally. */
export async function resetPassword(token: unknown, password: unknown, client: Client) {
  const user = await resetTokenUser(token);
  if (!user) throw new AccountError("This link has expired or was already used. Ask an admin for a new one.", 410);
  await checkNewPassword(password, user.email);
  // Marking the link used is what claims it, so it works once even if sent twice at the same moment.
  if (!(await run("UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL", Date.now(), sha256(token as string)))) {
    throw new AccountError("This link has expired or was already used. Ask an admin for a new one.", 410);
  }
  await setPassword(user, password);
  await revokeSessions(user.id);
  await audit("account.password_reset", { actor: user.id, target: user.id, ip: client.ip });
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

export async function createInvite(actor: string, opts: { note?: unknown; maxUses?: unknown; days?: unknown }, client: Client): Promise<Invite> {
  const maxUses = Math.round(Number(opts.maxUses ?? 1));
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 10_000) throw new AccountError("Uses must be 1-10000.");
  const days = opts.days === null || opts.days === undefined || opts.days === "" ? null : Number(opts.days);
  if (days !== null && (!Number.isFinite(days) || days <= 0 || days > 3650)) throw new AccountError("Expiry must be 1-3650 days, or empty.");
  const code = newInviteCode();
  await run(
    "INSERT INTO invites (code, note, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?)",
    code,
    String(opts.note ?? "").trim().slice(0, 200),
    actor,
    Date.now(),
    days ? Date.now() + days * DAY_MS : null,
    maxUses,
  );
  await audit("admin.invite_create", { actor, ip: client.ip, detail: { code, maxUses, days } });
  return (await listInvites()).find((i) => i.code === code)!;
}

export async function listInvites(): Promise<Invite[]> {
  const rows = await all<InviteRow & { creator: string | null }>(
    "SELECT i.*, u.email AS creator FROM invites i LEFT JOIN users u ON u.id = i.created_by ORDER BY i.created_at DESC",
  );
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

export async function revokeInvite(code: string, actor: string, client: Client): Promise<boolean> {
  const changed = (await run("UPDATE invites SET revoked = 1 WHERE code = ?", code)) > 0;
  if (changed) await audit("admin.invite_revoke", { actor, ip: client.ip, detail: { code } });
  return changed;
}

// ---------------------------------------------------------------- usage

/** The daily request limit for a user: their own, else the site default (null = unlimited). Admins have none. */
export async function limitFor(user: UserRow): Promise<number | null> {
  if (user.role === "admin") return null;
  return user.daily_limit ?? (await getSettings()).dailyLimit;
}

export function requestsToday(userId: string): Promise<number> {
  return count("SELECT COALESCE(SUM(requests), 0) AS n FROM usage WHERE user_id = ? AND day = ?", userId, utcDay());
}

/** Counts one model request, before it runs (so stopped replies count too). */
export async function recordRequest(userId: string, model: string) {
  await run(
    `INSERT INTO usage (user_id, day, model, requests) VALUES (?, ?, ?, 1)
     ON CONFLICT (user_id, day, model) DO UPDATE SET requests = usage.requests + 1`,
    userId,
    utcDay(),
    model.slice(0, 120),
  );
}

/** Adds the token counts the model server reported at the end of a reply. */
export async function recordTokens(userId: string, model: string, prompt: number, completion: number) {
  await run(
    `INSERT INTO usage (user_id, day, model, prompt_tokens, completion_tokens) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, day, model) DO UPDATE SET prompt_tokens = usage.prompt_tokens + excluded.prompt_tokens,
       completion_tokens = usage.completion_tokens + excluded.completion_tokens`,
    userId,
    utcDay(),
    model.slice(0, 120),
    Math.max(0, prompt | 0),
    Math.max(0, completion | 0),
  );
}

export async function usageSummary(user: UserRow, days = 30): Promise<UsageSummary> {
  const since = utcDay(Date.now() - (days - 1) * DAY_MS);
  const rows = await all<{ day: string; requests: number; p: number; c: number }>(
    `SELECT day, SUM(requests) AS requests, SUM(prompt_tokens) AS p, SUM(completion_tokens) AS c
     FROM usage WHERE user_id = ? AND day >= ? GROUP BY day`,
    user.id,
    since,
  );
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const list: UsageDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = utcDay(Date.now() - i * DAY_MS);
    const r = byDay.get(day);
    list.push({ day, requests: r?.requests ?? 0, promptTokens: r?.p ?? 0, completionTokens: r?.c ?? 0 });
  }
  const t = (await get<{ r: number; p: number; c: number }>(
    "SELECT COALESCE(SUM(requests),0) AS r, COALESCE(SUM(prompt_tokens),0) AS p, COALESCE(SUM(completion_tokens),0) AS c FROM usage WHERE user_id = ?",
    user.id,
  ))!;
  return {
    today: list.at(-1)!.requests,
    limit: await limitFor(user),
    days: list,
    totals: { requests: t.r, promptTokens: t.p, completionTokens: t.c },
  };
}

// ---------------------------------------------------------------- admin actions on users

export interface AdminPatch {
  role?: unknown;
  staffRole?: unknown;
  status?: unknown;
  reason?: unknown;
  name?: unknown;
  email?: unknown;
  dailyLimit?: unknown;
  disable2fa?: unknown;
}

/** Applies an admin's edit to an account. Keeps at least one active admin, and logs every change. */
export async function adminUpdateUser(targetId: string, patch: AdminPatch, actor: string, client: Client): Promise<UserRow> {
  return transaction(async () => {
    // The admin rows are locked first, so two admins demoting each other can't leave none.
    await run("SELECT id FROM users WHERE role = 'admin' FOR UPDATE");
    const user = await getUser(targetId);
    if (!user) throw new AccountError("No such account.", 404);
    const changes: Record<string, unknown> = {};
    const role = patch.role ?? user.role;
    if (role !== "user" && role !== "admin") throw new AccountError("Unknown role.");
    let staffRole = role === "admin" ? (staffRoleOf(user) ?? "viewer") : null;
    if (patch.staffRole !== undefined && role === "admin") {
      staffRole = parseStaffRole(patch.staffRole);
      if (!staffRole) throw new AccountError("Unknown staff role.");
    }
    const after: UserRow = { ...user, role: role as Role, staff_role: staffRole, status: (patch.status ?? user.status) as UserStatus };
    if (isActiveFullAdmin(user) && !isActiveFullAdmin(after) && (await activeAdmins()) <= 1) {
      throw new AccountError("That is the only active admin. Make someone else an admin first.", 409);
    }

    if (role !== user.role || staffRole !== staffRoleOf(user)) {
      await run("UPDATE users SET role = ?, staff_role = ? WHERE id = ?", role, staffRole, targetId);
      if (role !== user.role) changes.role = role;
      if (staffRole !== staffRoleOf(user)) changes.staffRole = staffRole;
      // No longer staff: their console sessions end now (product sessions stay).
      if (role === "user") await run("DELETE FROM sessions WHERE user_id = ? AND surface = 'admin'", targetId);
    }
    if (patch.status !== undefined && patch.status !== user.status) {
      if (patch.status !== "active" && patch.status !== "suspended") throw new AccountError("Unknown status.");
      const reason = patch.status === "suspended" ? String(patch.reason ?? "").trim().slice(0, 300) : "";
      await run("UPDATE users SET status = ?, suspended_reason = ? WHERE id = ?", patch.status, reason, targetId);
      if (patch.status === "suspended") await revokeSessions(targetId);
      changes.status = patch.status;
      if (reason) changes.reason = reason;
    }
    if (patch.name !== undefined) {
      await run("UPDATE users SET name = ? WHERE id = ?", cleanName(patch.name), targetId);
      changes.name = cleanName(patch.name);
    }
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email);
      if (!email) throw new AccountError("Enter a valid email address.");
      if (email !== user.email) {
        if (await getUserByEmail(email)) throw new AccountError("An account with that email already exists.", 409);
        await run("UPDATE users SET email = ? WHERE id = ?", email, targetId);
        changes.email = email;
      }
    }
    if (patch.dailyLimit !== undefined) {
      const limit = cleanLimit(patch.dailyLimit);
      await run("UPDATE users SET daily_limit = ? WHERE id = ?", limit, targetId);
      changes.dailyLimit = limit;
    }
    if (patch.disable2fa === true && user.totp_secret) {
      await clearTotp(targetId);
      changes.twoFactor = false;
    }
    if (Object.keys(changes).length) {
      await run("UPDATE users SET updated_at = ? WHERE id = ?", Date.now(), targetId);
      await audit("admin.user_update", { actor, target: targetId, ip: client.ip, detail: changes });
    }
    return (await getUser(targetId))!;
  }).catch((e) => {
    throw uniqueEmail(e);
  });
}

export async function adminDeleteUser(targetId: string, actor: string, client: Client) {
  await transaction(async () => {
    await run("SELECT id FROM users WHERE role = 'admin' FOR UPDATE");
    const user = await getUser(targetId);
    if (!user) throw new AccountError("No such account.", 404);
    if (isActiveFullAdmin(user) && (await activeAdmins()) <= 1) {
      throw new AccountError("That is the only active admin.", 409);
    }
    await run("DELETE FROM users WHERE id = ?", targetId);
    await audit("admin.user_delete", { actor, target: targetId, ip: client.ip, detail: { email: user.email } });
  });
}

/** Drops expired sessions and used/expired reset links (run now and then; cheap). */
export async function sweepExpired() {
  const now = Date.now();
  await run("DELETE FROM sessions WHERE expires_at < ?", now);
  await run("DELETE FROM auth_challenges WHERE expires_at < ?", now);
  await run("DELETE FROM password_resets WHERE expires_at < ? OR used_at IS NOT NULL", now - DAY_MS);
}
