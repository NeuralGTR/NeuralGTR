import { adminRoute, json } from "@/lib/server/accounts/http";
import { createResetToken } from "@/lib/server/accounts/store";

/** A one-time set-password link (24 h) for staff to send the person; there is no email yet. */
export const POST = adminRoute<{ id: string }>("users.manage", async ({ user, client, target }, { id }) => {
  await target(id, "users.manage");
  return json(await createResetToken(id, user.id, client));
});
