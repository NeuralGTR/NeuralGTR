import { json, userRoute } from "@/lib/server/accounts/http";
import { AccountError, audit, revokeSession } from "@/lib/server/accounts/store";

/** Signs out one device (its id comes from GET /api/account). */
export const DELETE = userRoute<{ id: string }>(async ({ user, client }, { id }) => {
  if (!(await revokeSession(user.id, id))) throw new AccountError("That device is already signed out.", 404);
  await audit("account.session_revoke", { actor: user.id, target: user.id, ip: client.ip });
  return json({ ok: true });
});
