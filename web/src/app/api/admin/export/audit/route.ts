import { csvResponse, csvTime, toCsv } from "@/lib/csv";
import { EXPORT_MAX } from "@/lib/server/accounts/admin";
import { adminHandler } from "@/lib/server/accounts/http";
import { audit, auditEntries } from "@/lib/server/accounts/store";

/** The audit log with the Audit page's filters (`?action=&actor=&user=`), newest first, as CSV. */
export const GET = adminHandler(["audit.view", "data.export"], async ({ request, user, client }) => {
  const p = new URL(request.url).searchParams;
  const filters = { action: p.get("action") || undefined, actor: p.get("actor") || undefined, target: p.get("user") || undefined };
  const { items, total } = await auditEntries({ ...filters, limit: EXPORT_MAX });
  await audit("admin.export", { actor: user.id, ip: client.ip, detail: { what: "audit", rows: items.length, ...filters } });
  const csv = toCsv(
    ["id", "at", "action", "actor_id", "actor_email", "target_id", "target_email", "ip", "detail"],
    items.map((e) => [e.id, csvTime(e.at), e.action, e.actor?.id, e.actor?.email, e.target?.id, e.target?.email, e.ip, JSON.stringify(e.detail)]),
  );
  const res = csvResponse(`neuralgtr-audit-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  if (total > EXPORT_MAX) res.headers.set("X-Truncated", String(EXPORT_MAX));
  return res;
});
