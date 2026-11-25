import { userDetail } from "@/lib/server/accounts/admin";
import { adminRoute, body, json } from "@/lib/server/accounts/http";
import { AccountError, adminDeleteUser, adminUpdateUser, type AdminPatch } from "@/lib/server/accounts/store";

type P = { id: string };

export const GET = adminRoute<P>(async (_, { id }) => {
  const detail = await userDetail(id);
  if (!detail) throw new AccountError("No such account.", 404);
  return json(detail);
});

/** Role, status (suspend with a reason), name, email, daily limit, or `disable2fa: true`. */
export const PATCH = adminRoute<P>(async ({ request, user, client }, { id }) => {
  const patch = await body<AdminPatch>(request);
  await adminUpdateUser(id, patch, user.id, client);
  return json(await userDetail(id));
});

export const DELETE = adminRoute<P>(async ({ user, client }, { id }) => {
  if (id === user.id) throw new AccountError("Delete your own account from the Account page.", 409);
  await adminDeleteUser(id, user.id, client);
  return json({ ok: true });
});
