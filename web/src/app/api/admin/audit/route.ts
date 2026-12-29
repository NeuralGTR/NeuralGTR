import { adminHandler, json } from "@/lib/server/accounts/http";
import { auditEntries } from "@/lib/server/accounts/store";

/** The audit log, newest first: `?action=auth.&actor=<id or email>&user=<id>&page=`. */
export const GET = adminHandler("audit.view", async ({ request }) => {
  const p = new URL(request.url).searchParams;
  const page = Math.max(1, Number(p.get("page")) || 1);
  const pageSize = 50;
  const { items, total } = await auditEntries({
    action: p.get("action") || undefined,
    actor: p.get("actor") || undefined,
    target: p.get("user") || undefined,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return json({ items, total, page, pageSize });
});
