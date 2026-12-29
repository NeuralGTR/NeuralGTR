import { csvResponse, csvTime, toCsv } from "@/lib/csv";
import { EXPORT_MAX, listUsers } from "@/lib/server/accounts/admin";
import { adminHandler } from "@/lib/server/accounts/http";
import { audit } from "@/lib/server/accounts/store";

/** Every account matching the Users filters (`?q=&role=&status=&sort=`), as CSV. Never passwords or secrets. */
export const GET = adminHandler(["users.view", "data.export"], async ({ request, user, client }) => {
  const p = new URL(request.url).searchParams;
  const filters = { q: p.get("q") ?? undefined, role: p.get("role") ?? undefined, status: p.get("status") ?? undefined, sort: p.get("sort") ?? undefined };
  const { items, total } = await listUsers({ ...filters, all: true });
  await audit("admin.export", { actor: user.id, ip: client.ip, detail: { what: "users", rows: items.length, ...filters } });
  const csv = toCsv(
    ["id", "email", "name", "role", "staff_role", "status", "suspended_reason", "two_step", "passkeys", "daily_limit", "requests_today", "requests_total", "tokens_total", "created_at", "last_login_at", "last_seen_at"],
    items.map((u) => [
      u.id,
      u.email,
      u.name,
      u.role,
      u.staffRole ?? "",
      u.status,
      u.suspendedReason,
      u.twoFactor,
      u.passkeys,
      u.dailyLimit,
      u.requestsToday,
      u.requestsTotal,
      u.tokensTotal,
      csvTime(u.createdAt),
      csvTime(u.lastLoginAt),
      csvTime(u.lastSeenAt),
    ]),
  );
  const res = csvResponse(`neuralgtr-accounts-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  if (total > EXPORT_MAX) res.headers.set("X-Truncated", String(EXPORT_MAX));
  return res;
});
