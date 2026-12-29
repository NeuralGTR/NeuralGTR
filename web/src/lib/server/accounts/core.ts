import "server-only";

/** Accounts store, shared parts: errors, limits, row types, site settings and the audit log. */

import type { AdminSettings, AuditEntry, PublicUser, Role, SecurityEvent, SignupMode, UserStatus } from "@/lib/accounts/types";
import type { StaffRole } from "@/lib/accounts/permissions";
import { normalizeEmail } from "@/lib/accounts/validate";
import { ROLLOUT_DEFAULT_DAYS, ROLLOUT_MAX_DAYS, rolloutDays } from "@/lib/desktop/rollout";
import { requestSurface } from "@/lib/server/request-surface";
import { all, count, run, transaction } from "./db";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** A failure the user should see, with its HTTP status. */
export class AccountError extends Error {
  readonly status: number;
  /** For 429: how long to wait, sent as Retry-After. */
  readonly retryAfterMs?: number;
  constructor(message: string, status = 400, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Product sessions end after 30 days without use (idle), and 90 days after sign-in at the latest (absolute). */
export const SESSION_DAYS = 30;
export const SESSION_MAX_DAYS = 90;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MFA_MINUTES = 10;
/** Admin console sessions end after an hour without use, and 12 hours after sign-in at the latest. */
export const MFA_FIRST =
  "The admin console needs a strong sign-in: a passkey or two-step verification. Add one in your account (Security) on the main site first.";
export const ADMIN_IDLE_MS = 60 * 60_000;
export const ADMIN_MAX_MS = 12 * 60 * 60_000;

/** Sessions made by this process: 'admin' on the admin host, 'app' everywhere else. */
export const sessionSurface = async (): Promise<"app" | "admin"> => ((await requestSurface()) === "admin" ? "admin" : "app");
export const RESET_HOURS = 24;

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
  /** When the account last proved it gets mail at `email` (docs/product/mail.md#confirming-the-address); null = not yet. */
  email_verified_at: number | null;
  last_login_at: number | null;
  last_seen_at: number | null;
  /** How many passkeys the account has (counted by `USER_SELECT`). */
  passkey_count?: number;
  /** How many Google accounts are linked (counted by `USER_SELECT`; at most one). */
  google_count?: number;
}

/** True when the account has a real password (a Google-made or admin-made one has an unusable hash). */
export const hasPassword = (u: Pick<UserRow, "password_hash">): boolean => !u.password_hash.startsWith("!unset$");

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
  google: (u.google_count ?? 0) > 0,
  hasPassword: hasPassword(u),
  emailVerified: u.email_verified_at !== null,
  createdAt: u.created_at,
});

/** A user row with its passkey and Google counts, so `toPublic` needs no second query. */
export const USER_SELECT =
  "SELECT u.*, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count, " +
  "(SELECT COUNT(*) FROM user_identities i WHERE i.user_id = u.id AND i.provider = 'google') AS google_count FROM users u";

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
  // Strict by default, so the hosting budget (docs/operations/hosting.md#the-hosting-budget) is shared by many people.
  allowanceWindow: 10,
  allowanceWeek: 20,
  guestWindow: 2,
  siteMonthHours: null,
  updateRolloutDays: ROLLOUT_DEFAULT_DAYS,
  updateReleasedToAll: null,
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
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw new AccountError(errorText("admin.promptInterval"));
    next.signupPromptEvery = n;
  }
  for (const key of ["perMinute", "concurrent"] as const) {
    if (patch[key] === undefined) continue;
    const n = Math.round(Number(patch[key]));
    if (!Number.isFinite(n) || n < 0 || n > 10_000) throw new AccountError(errorText("admin.rateLimits"));
    next[key] = n;
  }
  for (const key of ["allowanceWindow", "allowanceWeek", "guestWindow"] as const) {
    if (patch[key] === undefined) continue;
    const n = Math.round(Number(patch[key]));
    if (!Number.isFinite(n) || n < 0 || n > 100_000) throw new AccountError(errorText("admin.allowances"));
    next[key] = n;
  }
  if (patch.siteMonthHours !== undefined) {
    const v = patch.siteMonthHours as unknown;
    const n = v === null || v === "" ? null : Number(v);
    if (n !== null && (!Number.isFinite(n) || n <= 0 || n > 1_000_000)) throw new AccountError(errorText("admin.siteCap"));
    next.siteMonthHours = n;
  }
  if (patch.updateRolloutDays !== undefined) {
    const n = rolloutDays(Number(patch.updateRolloutDays));
    if (n === null) throw new AccountError(errorText("admin.rolloutDays", { max: ROLLOUT_MAX_DAYS }));
    next.updateRolloutDays = n;
  }
  if (patch.updateReleasedToAll !== undefined) {
    const v = patch.updateReleasedToAll as unknown;
    if (v !== null && !(typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v))) throw new AccountError(errorText("admin.releaseVersion"));
    next.updateReleasedToAll = v;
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
  if (!Number.isFinite(n) || n < 0) throw new AccountError(errorText("admin.dailyLimit"));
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
