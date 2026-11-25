import { adminRoute, json } from "@/lib/server/accounts/http";
import { AccountError, createResetToken, getUser } from "@/lib/server/accounts/store";

/** A one-time set-password link (24 h) for the admin to send the person; there is no email yet. */
export const POST = adminRoute<{ id: string }>(async ({ user, client }, { id }) => {
  if (!(await getUser(id))) throw new AccountError("No such account.", 404);
  return json(await createResetToken(id, user.id, client));
});
