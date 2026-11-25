import { adminRoute, json } from "@/lib/server/accounts/http";
import { AccountError, revokeInvite } from "@/lib/server/accounts/store";

export const DELETE = adminRoute<{ code: string }>("invites.manage", async ({ user, client }, { code }) => {
  if (!(await revokeInvite(code, user.id, client))) throw new AccountError("No such invite.", 404);
  return json({ ok: true });
});
