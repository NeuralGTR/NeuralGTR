import { userDetail } from "@/lib/server/accounts/admin";
import { adminRoute, body, json } from "@/lib/server/accounts/http";
import { AccountError, adminDeleteUser, adminUpdateUser, type AdminPatch } from "@/lib/server/accounts/store";

type P = { id: string };

export const GET = adminRoute<P>((_, { id }) => {
  const detail = userDetail(id);
  if (!detail) throw new AccountError("No such account.", 404);
  return json(detail);
});

/** Role, status (suspend with a reason), name, email, daily limit, or `disable2fa: true`. */
export const PATCH = adminRoute<P>(async ({ request, user, client }, { id }) => {
  const patch = await body<AdminPatch>(request);
  adminUpdateUser(id, patch, user.id, client);
  return json(userDetail(id));
});

export const DELETE = adminRoute<P>(({ user, client }, { id }) => {
  if (id === user.id) throw new AccountError("Delete your own account from the Account page.", 409);
  adminDeleteUser(id, user.id, client);
  return json({ ok: true });
});
