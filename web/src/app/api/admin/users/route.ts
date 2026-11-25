import { listUsers } from "@/lib/server/accounts/admin";
import { adminHandler, body, json } from "@/lib/server/accounts/http";
import { createResetToken, createUser, toPublic } from "@/lib/server/accounts/store";

/** Accounts, filtered and paged: `?q=&role=&status=&sort=&page=`. */
export const GET = adminHandler(async ({ request }) => {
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

/** Adds an account. Without a password, returns a set-password link for the admin to hand over. */
export const POST = adminHandler(async ({ request, user, client }) => {
  const b = await body<{ email?: unknown; name?: unknown; password?: unknown; role?: unknown }>(request);
  const role = b.role === "admin" ? "admin" : "user";
  const created = await createUser(
    { email: b.email, name: b.name, password: b.password === "" ? undefined : b.password, role },
    client,
    user.id,
  );
  const reset = b.password ? null : await createResetToken(created.id, user.id, client);
  return json({ user: toPublic(created), ...(reset ? { resetToken: reset.token, expiresAt: reset.expiresAt } : {}) }, { status: 201 });
});
