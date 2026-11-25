import "server-only";

import type { AdminStats, AdminUserDetail, AdminUserRow, Page } from "@/lib/accounts/types";
import { exportSync } from "@/lib/server/sync/store";

import { db } from "./db";
import { auditEntries, getUser, listSessions, toPublic, usageSummary, utcDay, type UserRow } from "./store";
import { listPasskeys } from "./passkeys";

/** Read-only queries behind the admin panel. Usage is counts only; chats are never on the server. */

const DAY_MS = 24 * 60 * 60 * 1000;

const count = (sql: string, ...args: (string | number)[]) => (db().prepare(sql).get(...args) as { n: number }).n;

export function adminStats(): AdminStats {
  const now = Date.now();
  const today = utcDay();
  const since30 = utcDay(now - 29 * DAY_MS);
  const since7 = utcDay(now - 6 * DAY_MS);

  const daily = new Map<string, AdminStats["daily"][number]>();
  for (let i = 29; i >= 0; i--) {
    const day = utcDay(now - i * DAY_MS);
    daily.set(day, { day, requests: 0, tokens: 0, signups: 0, activeUsers: 0 });
  }
  for (const r of db()
    .prepare(
      `SELECT day, SUM(requests) AS r, SUM(prompt_tokens + completion_tokens) AS t, COUNT(DISTINCT user_id) AS u
       FROM usage WHERE day >= ? GROUP BY day`,
    )
    .all(since30) as { day: string; r: number; t: number; u: number }[]) {
    const d = daily.get(r.day);
    if (d) Object.assign(d, { requests: r.r, tokens: r.t, activeUsers: r.u });
  }
  for (const r of db().prepare("SELECT created_at FROM users WHERE created_at >= ?").all(now - 30 * DAY_MS) as { created_at: number }[]) {
    const d = daily.get(utcDay(r.created_at));
    if (d) d.signups++;
  }

  const sum = (since: string) =>
    db().prepare("SELECT COALESCE(SUM(requests),0) AS r, COALESCE(SUM(prompt_tokens + completion_tokens),0) AS t FROM usage WHERE day >= ?").get(since) as {
      r: number;
      t: number;
    };
  const month = sum(since30);

  return {
    users: {
      total: count("SELECT COUNT(*) AS n FROM users"),
      admins: count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),
      suspended: count("SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'"),
      twoFactor: count("SELECT COUNT(*) AS n FROM users WHERE totp_secret IS NOT NULL"),
      new7d: count("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", now - 7 * DAY_MS),
    },
    // Active = signed in and seen (any page or request), not only chatting.
    active: {
      day: count("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ?", now - DAY_MS),
      week: count("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ?", now - 7 * DAY_MS),
      month: count("SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ?", now - 30 * DAY_MS),
    },
    sessions: count("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'session' AND expires_at > ?", now),
    shared: {
      chats: count("SELECT COUNT(*) AS n FROM shared_chats WHERE status = 'active'"),
      openReports: count("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    },
    requests: { today: sum(today).r, week: sum(since7).r, month: month.r },
    tokens: { month: month.t },
    daily: [...daily.values()],
    models: (
      db()
        .prepare(
          `SELECT model, SUM(requests) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
           FROM usage WHERE day >= ? GROUP BY model ORDER BY requests DESC LIMIT 10`,
        )
        .all(since30) as { model: string; requests: number; tokens: number }[]
    ).map((r) => ({ ...r })),
    topUsers: (
      db()
        .prepare(
          `SELECT u.id, u.email, SUM(g.requests) AS requests, SUM(g.prompt_tokens + g.completion_tokens) AS tokens
           FROM usage g JOIN users u ON u.id = g.user_id WHERE g.day >= ? GROUP BY u.id ORDER BY requests DESC LIMIT 10`,
        )
        .all(since7) as { id: string; email: string; requests: number; tokens: number }[]
    ).map((r) => ({ ...r })),
  };
}

const SORTS: Record<string, string> = {
  newest: "u.created_at DESC",
  oldest: "u.created_at ASC",
  active: "COALESCE(u.last_seen_at, 0) DESC",
  usage: "requests_total DESC",
  email: "u.email ASC",
};

export function listUsers(opts: { q?: string; role?: string; status?: string; sort?: string; page?: number; pageSize?: number }): Page<AdminUserRow> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.q?.trim()) {
    where.push("(u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.id = ?)");
    const like = `%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    args.push(like, like, opts.q.trim());
  }
  if (opts.role === "admin" || opts.role === "user") {
    where.push("u.role = ?");
    args.push(opts.role);
  }
  if (opts.status === "active" || opts.status === "suspended") {
    where.push("u.status = ?");
    args.push(opts.status);
  }
  if (opts.status === "2fa") where.push("u.totp_secret IS NOT NULL");
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 25));
  const page = Math.max(1, opts.page ?? 1);
  const total = count(`SELECT COUNT(*) AS n FROM users u ${w}`, ...args);
  const rows = db()
    .prepare(
      `SELECT u.*,
         (SELECT COALESCE(SUM(requests),0) FROM usage WHERE user_id = u.id AND day = ?) AS requests_today,
         (SELECT COALESCE(SUM(requests),0) FROM usage WHERE user_id = u.id) AS requests_total,
         (SELECT COALESCE(SUM(prompt_tokens + completion_tokens),0) FROM usage WHERE user_id = u.id) AS tokens_total
       FROM users u ${w} ORDER BY ${SORTS[opts.sort ?? ""] ?? SORTS.newest} LIMIT ? OFFSET ?`,
    )
    .all(utcDay(), ...args, pageSize, (page - 1) * pageSize) as unknown as (UserRow & {
    requests_today: number;
    requests_total: number;
    tokens_total: number;
  })[];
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

export function userDetail(id: string): AdminUserDetail | null {
  const user = getUser(id);
  if (!user) return null;
  const usage = usageSummary(user);
  const t = db()
    .prepare("SELECT COALESCE(SUM(prompt_tokens + completion_tokens),0) AS t FROM usage WHERE user_id = ?")
    .get(id) as { t: number };
  return {
    user: toAdminRow({ ...user, requests_today: usage.today, requests_total: usage.totals.requests, tokens_total: t.t }),
    sessions: listSessions(id),
    usage,
    models: (
      db()
        .prepare(
          `SELECT model, SUM(requests) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
           FROM usage WHERE user_id = ? GROUP BY model ORDER BY requests DESC`,
        )
        .all(id) as { model: string; requests: number; tokens: number }[]
    ).map((r) => ({ ...r })),
    audit: auditEntries({ target: id, limit: 30 }).items,
  };
}

/** Everything the server holds about one account, as JSON (the user's own data export). */
export function exportAccount(id: string) {
  const user = getUser(id);
  if (!user) return null;
  return {
    exportedAt: new Date().toISOString(),
    note: "Includes the chats, projects, memories and settings synced to your account (decrypted). Private chats are never synced; shared chats are in the sharing export.",
    account: { ...toPublic(user), dailyLimit: user.daily_limit, lastLoginAt: user.last_login_at, passwordChangedAt: user.password_changed_at },
    sessions: listSessions(id),
    passkeys: listPasskeys(id),
    usage: db().prepare("SELECT day, model, requests, prompt_tokens, completion_tokens FROM usage WHERE user_id = ? ORDER BY day").all(id),
    activity: auditEntries({ target: id, limit: 1000 }).items,
    synced: exportSync(id),
  };
}
