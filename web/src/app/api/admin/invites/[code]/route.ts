import { adminRoute, json } from "@/lib/server/accounts/http";
import { AccountError, revokeInvite } from "@/lib/server/accounts/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

export const DELETE = adminRoute<{ code: string }>("invites.manage", async ({ user, client }, { code }) => {
  if (!(await revokeInvite(code, user.id, client))) throw new AccountError(errorText("admin.noSuchInvite"), 404);
  return json({ ok: true });
});
