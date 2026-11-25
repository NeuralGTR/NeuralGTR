import { parseStaffRole } from "@/lib/accounts/permissions";
import { listUsers } from "@/lib/server/accounts/admin";
import { adminHandler, body, json } from "@/lib/server/accounts/http";
import { createResetToken, createUser, toPublic } from "@/lib/server/accounts/store";

/** Accounts, filtered and paged: `?q=&role=&status=&sort=&page=&pageSize=`. */
export const GET = adminHandler("users.view", async ({ request }) => {
  const p = new URL(request.url).searchParams;
  return json(
    await listUsers({
      q: p.get("q") ?? undefined,
      role: p.get("role") ?? undefined,
      status: p.get("status") ?? undefined,
      sort: p.get("sort") ?? undefined,
      page: Number(p.get("page")) || 1,
      pageSize: Number(p.get("pageSize")) || 25,
    }),
  );
});

/**
 * Adds an account: `{email, name, password?, staffRole?}`. A staff role (making it staff) needs
 * `staff.manage`. Without a password, returns a set-password link for staff to hand over.
 */
export const POST = adminHandler("users.manage", async ({ request, user, client, require }) => {
  const b = await body<{ email?: unknown; name?: unknown; password?: unknown; role?: unknown; staffRole?: unknown }>(request);
  // `role: "admin"` (older clients) means a staff account; its role defaults to viewer.
  const staffRole = parseStaffRole(b.staffRole) ?? (b.role === "admin" ? "viewer" : null);
  if (staffRole) require("staff.manage");
  const created = await createUser(
    { email: b.email, name: b.name, password: b.password === "" ? undefined : b.password, role: staffRole ? "admin" : "user", staffRole: staffRole ?? undefined },
    client,
    user.id,
  );
  const reset = b.password ? null : await createResetToken(created.id, user.id, client);
  return json({ user: toPublic(created), ...(reset ? { resetToken: reset.token, expiresAt: reset.expiresAt } : {}) }, { status: 201 });
});
