import "server-only";

import type { AdminStats, AdminUserDetail, AdminUserRow, Page, StaffOverview } from "@/lib/accounts/types";
import { exportSync } from "@/lib/server/sync/store";

import { all, count, get } from "./db";
import { parseStaffRole } from "@/lib/accounts/permissions";

import { USER_SELECT, auditEntries, getUser, listSessions, staffRoleOf, toPublic, usageSummary, utcDay, type UserRow } from "./store";
import { listPasskeys } from "./passkeys";

/** Read-only queries behind the admin panel. Usage is counts only; chats are never on the server. */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Most rows one CSV export holds. */
export const EXPORT_MAX = 50_000;

export async function adminStats(): Promise<AdminStats> {
  const now = Date.now();
  const today = utcDay();
  const since30 = utcDay(now - 29 * DAY_MS);
  const since7 = utcDay(now - 6 * DAY_MS);

  const daily = new Map<string, AdminStats["daily"][number]>();
  for (let i = 29; i >= 0; i--) {
    const day = utcDay(now - i * DAY_MS);
    daily.set(day, { day, requests: 0, tokens: 0, signups: 0, activeUsers: 0 });
  }
  for (const r of await all<{ day: string; r: number; t: number; u: number }>(
    `SELECT day, SUM(requests) AS r, SUM(prompt_tokens + completion_tokens) AS t, COUNT(DISTINCT user_id) AS u
     FROM usage WHERE day >= ? GROUP BY day`,
    since30,
  )) {
    const d = daily.get(r.day);
    if (d) Object.assign(d, { requests: r.r, tokens: r.t, activeUsers: r.u });
  }
  for (const r of await all<{ created_at: number }>("SELECT created_at FROM users WHERE created_at >= ?", now - 30 * DAY_MS)) {
    const d = daily.get(utcDay(r.created_at));
    if (d) d.signups++;
  }

  const sum = async (since: string) =>
    (await get<{ r: number; t: number }>(
      "SELECT COALESCE(SUM(requests),0) AS r, COALESCE(SUM(prompt_tokens + completion_tokens),0) AS t FROM usage WHERE day >= ?",
      since,
    ))!;
  const month = await sum(since30);

  return {
    users: {
      total: await count("SELECT COUNT(*) AS n FROM users"),
      admins: await count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),
      suspended: await count("SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'"),
      twoFactor: await count("SELECT COUNT(*) AS n FROM users WHERE totp_secret IS NOT NULL"),
      new7d: await count("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", now - 7 * DAY_MS),
    },
    // Active = signed in and seen (any page or request), not only chatting.
    active: {
      day: await count("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ?", now - DAY_MS),
      week: await count("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ?", now - 7 * DAY_MS),
      month: await count("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ?", now - 30 * DAY_MS),
    },
    sessions: await count("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'session' AND expires_at > ?", now),
    shared: {
      chats: await count("SELECT COUNT(*) AS n FROM shared_chats WHERE status = 'active'"),
      openReports: await count("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    },
    requests: { today: (await sum(today)).r, week: (await sum(since7)).r, month: month.r },
    tokens: { month: month.t },
    daily: [...daily.values()],
    models: await all<{ model: string; requests: number; tokens: number }>(
      `SELECT model, SUM(requests) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
       FROM usage WHERE day >= ? GROUP BY model ORDER BY requests DESC LIMIT 10`,
      since30,
    ),
    topUsers: await all<{ id: string; email: string; requests: number; tokens: number }>(
      `SELECT u.id, u.email, SUM(g.requests) AS requests, SUM(g.prompt_tokens + g.completion_tokens) AS tokens
       FROM usage g JOIN users u ON u.id = g.user_id WHERE g.day >= ? GROUP BY u.id ORDER BY requests DESC LIMIT 10`,
      since7,
    ),
  };
}

const SORTS: Record<string, string> = {
  newest: "u.created_at DESC",
  oldest: "u.created_at ASC",
  active: "COALESCE(u.last_seen_at, 0) DESC",
  usage: "requests_total DESC",
  email: "u.email ASC",
};

export async function listUsers(opts: {
  q?: string;
  role?: string;
  status?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
  /** Exports: every matching account (up to EXPORT_MAX), ignoring page and pageSize. */
  all?: boolean;
}): Promise<Page<AdminUserRow>> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.q?.trim()) {
    where.push("(u.email ILIKE ? ESCAPE '\\' OR u.name ILIKE ? ESCAPE '\\' OR u.id = ?)");
    const like = `%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    args.push(like, like, opts.q.trim());
  }
  // `admin` = all staff; a staff role picks one of them.
  if (opts.role === "admin" || opts.role === "user") {
    where.push("u.role = ?");
    args.push(opts.role);
  } else if (parseStaffRole(opts.role)) {
    where.push("u.role = 'admin' AND COALESCE(u.staff_role, 'admin') = ?");
    args.push(opts.role!);
  }
  if (opts.status === "active" || opts.status === "suspended") {
    where.push("u.status = ?");
    args.push(opts.status);
  }
  if (opts.status === "2fa") where.push("u.totp_secret IS NOT NULL");
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const pageSize = opts.all ? EXPORT_MAX : Math.min(100, Math.max(1, opts.pageSize ?? 25));
  const page = opts.all ? 1 : Math.max(1, opts.page ?? 1);
  const total = await count(`SELECT COUNT(*) AS n FROM users u ${w}`, ...args);
  const rows = await all<UserRow & { requests_today: number; requests_total: number; tokens_total: number }>(
    `SELECT * FROM (
       SELECT x.*,
         (SELECT COALESCE(SUM(requests),0) FROM usage WHERE user_id = x.id AND day = ?) AS requests_today,
         (SELECT COALESCE(SUM(requests),0) FROM usage WHERE user_id = x.id) AS requests_total,
         (SELECT COALESCE(SUM(prompt_tokens + completion_tokens),0) FROM usage WHERE user_id = x.id) AS tokens_total
       FROM (${USER_SELECT} ${w}) x
     ) u ORDER BY ${SORTS[opts.sort ?? ""] ?? SORTS.newest} LIMIT ? OFFSET ?`,
    utcDay(),
    ...args,
    pageSize,
    (page - 1) * pageSize,
  );
  return { items: rows.map(toAdminRow), total, page, pageSize };
}

function toAdminRow(u: UserRow & { requests_today?: number; requests_total?: number; tokens_total?: number }): AdminUserRow {
  return {
    ...toPublic(u),
    lastSeenAt: u.last_seen_at,
    lastLoginAt: u.last_login_at,
    dailyLimit: u.daily_limit,
    suspendedReason: u.suspended_reason,
    requestsToday: u.requests_today ?? 0,
    requestsTotal: u.requests_total ?? 0,
    tokensTotal: u.tokens_total ?? 0,
  };
}

export async function userDetail(id: string): Promise<AdminUserDetail | null> {
  const user = await getUser(id);
  if (!user) return null;
  const usage = await usageSummary(user);
  const t = await count("SELECT COALESCE(SUM(prompt_tokens + completion_tokens),0) AS n FROM usage WHERE user_id = ?", id);
  return {
    user: toAdminRow({ ...user, requests_today: usage.today, requests_total: usage.totals.requests, tokens_total: t }),
    sessions: await listSessions(id),
    usage,
    models: await all<{ model: string; requests: number; tokens: number }>(
      `SELECT model, SUM(requests) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
       FROM usage WHERE user_id = ? GROUP BY model ORDER BY requests DESC`,
      id,
    ),
    audit: (await auditEntries({ target: id, limit: 30 })).items,
  };
}

/** Everything the server holds about one account, as JSON (the user's own data export). */
export async function exportAccount(id: string) {
  const user = await getUser(id);
  if (!user) return null;
  return {
    exportedAt: new Date().toISOString(),
    note: "Includes the chats, projects, memories and settings synced to your account (decrypted). Private chats are never synced; shared chats are in the sharing export.",
    account: { ...toPublic(user), dailyLimit: user.daily_limit, lastLoginAt: user.last_login_at, passwordChangedAt: user.password_changed_at },
    sessions: await listSessions(id),
    passkeys: await listPasskeys(id),
    identities: await all(
      "SELECT provider, email, created_at AS linkedAt, last_used_at AS lastUsedAt FROM user_identities WHERE user_id = ? ORDER BY created_at",
      id,
    ),
    usage: await all("SELECT day, model, requests, prompt_tokens, completion_tokens FROM usage WHERE user_id = ? ORDER BY day", id),
    activity: (await auditEntries({ target: id, limit: 1000 })).items,
    synced: await exportSync(id),
  };
}

// ---------------------------------------------------------------- staff

/** Everyone on staff with their role, and every live console session (docs/product/admin.md#staff). */
export async function staffOverview(surface: "app" | "admin", currentSessionId: string): Promise<StaffOverview> {
  const now = Date.now();
  const staff = await all<UserRow>(`${USER_SELECT} WHERE u.role = 'admin' ORDER BY u.email`);
  // On one host there are no separate console sessions: staff use their product sessions there.
  const sessions = await all<{
    id: string;
    user_id: string;
    email: string;
    created_at: number;
    last_seen_at: number;
    expires_at: number;
    ip: string;
    user_agent: string;
    method: string;
  }>(
    `SELECT s.*, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.kind = 'session' AND s.surface = ? AND s.expires_at > ? AND u.role = 'admin'
     ORDER BY s.last_seen_at DESC`,
    surface,
    now,
  );
  return {
    separateHost: surface === "admin",
    staff: staff.map((u) => ({
      ...toPublic(u),
      staffRole: staffRoleOf(u)!,
      lastSeenAt: u.last_seen_at,
      sessions: sessions.filter((s) => s.user_id === u.id).length,
    })),
    sessions: sessions.map((s) => ({
      id: s.id,
      user: { id: s.user_id, email: s.email },
      createdAt: s.created_at,
      lastSeenAt: s.last_seen_at,
      expiresAt: s.expires_at,
      ip: s.ip,
      userAgent: s.user_agent,
      method: s.method || undefined,
      current: s.id === currentSessionId,
    })),
  };
}

/** Ends one console session of a staff member; returns whose it was, or null when there was none. */
export async function endStaffSession(sessionId: string, surface: "app" | "admin"): Promise<{ userId: string } | null> {
  const row = await get<{ user_id: string }>(
    `DELETE FROM sessions s USING users u WHERE s.id = ? AND s.surface = ? AND u.id = s.user_id AND u.role = 'admin' RETURNING s.user_id`,
    sessionId,
    surface,
  );
  return row ? { userId: row.user_id } : null;
}
