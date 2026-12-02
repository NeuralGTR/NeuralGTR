import "server-only";

/** Accounts: creating users, profile, email and password changes, deleting an account, password reset links. */

import type { Role } from "@/lib/accounts/types";
import type { StaffRole } from "@/lib/accounts/permissions";
import { cleanName, normalizeEmail, passwordProblem } from "@/lib/accounts/validate";
import { hashPassword, newId, newToken, sha256, verifyPassword } from "./crypto";
import { BREACHED, breachCount } from "./breach";
import { count, get, run, transaction } from "./db";
import { AccountError, audit, type Client, getSettings, hasPassword, RESET_HOURS, staffRoleOf, USER_SELECT, type UserRow } from "./core";
import { recentlyReauthenticated, revokeSessions, secureSessions } from "./auth";
import { type InviteRow } from "./invites";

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
export const activeAdmins = () => count(`SELECT COUNT(*) AS n FROM users WHERE ${FULL_ADMIN} AND status = 'active'`);
export const isActiveFullAdmin = (u: UserRow) => staffRoleOf(u) === "admin" && u.status === "active";

export interface CreateUserInput {
  email: unknown;
  name?: unknown;
  password?: unknown;
  role?: Role;
  /** For staff: how much they may do in the console (default: viewer when an admin adds them). */
  staffRole?: StaffRole;
  invite?: unknown;
  /** The Terms of Service and Privacy Policy version the person agreed to (self sign-up only). */
  termsVersion?: string;
  /** How the account was made, for the audit log: "google" (docs/product/accounts.md#google-sign-in). */
  method?: string;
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
        `INSERT INTO users (id, email, name, password_hash, role, staff_role, created_at, updated_at, password_changed_at, terms_version, terms_accepted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        email,
        name,
        passwordHash,
        role,
        staffRole,
        now,
        now,
        input.password !== undefined ? now : null,
        input.termsVersion ?? null,
        input.termsVersion ? now : null,
      );
      await audit(actor ? "admin.user_create" : "account.signup", {
        actor: actor ?? id,
        target: id,
        ip: client.ip,
        detail: { role, ...(staffRole ? { staffRole } : {}), ...(invite ? { invite } : {}), ...(input.termsVersion ? { terms: input.termsVersion } : {}), ...(input.method ? { method: input.method } : {}) },
      });
      return (await getUser(id))!;
    });
  } catch (e) {
    throw uniqueEmail(e);
  }
}

/** Postgres' unique-violation (two requests for the same email at once) as the usual 409. */
export function uniqueEmail(e: unknown): unknown {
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
  await requireReauth(user, password, keepSession);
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
 * Re-authentication that works for every account: the password when there is one, else a fresh Google sign-in
 * (docs/product/accounts.md#accounts-with-no-password), which marks this session for `REAUTH_MINUTES`.
 */
export async function requireReauth(user: UserRow, password: unknown, sessionId?: string) {
  if (hasPassword(user)) return requirePassword(user, password);
  if (!(await recentlyReauthenticated(sessionId))) {
    throw new AccountError("Confirm it's you with Google first, then try again.", 403);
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
  await requireReauth(user, current, keepSession);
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
export async function deleteOwnAccount(userId: string, password: unknown, client: Client, sessionId?: string) {
  const user = (await getUser(userId))!;
  await requireReauth(user, password, sessionId);
  if (isActiveFullAdmin(user) && (await activeAdmins()) <= 1) {
    throw new AccountError("You are the only admin. Make someone else an admin first.", 409);
  }
  await run("DELETE FROM users WHERE id = ?", userId);
  await audit("account.delete", { actor: userId, target: userId, ip: client.ip, detail: { email: user.email } });
}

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
