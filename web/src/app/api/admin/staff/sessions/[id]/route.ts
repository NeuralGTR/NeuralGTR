import { endStaffSession } from "@/lib/server/accounts/admin";
import { adminRoute, json } from "@/lib/server/accounts/http";
import { AccountError, audit } from "@/lib/server/accounts/store";
import { sessionSurface } from "@/lib/server/accounts/core";

/** Signs one staff member's console session out (the id is the session's hash, never its token). */
export const DELETE = adminRoute<{ id: string }>("staff.manage", async ({ user, sessionId, client }, { id }) => {
  if (id === sessionId) throw new AccountError("That is this session. Use Sign out instead.", 409);
  const ended = await endStaffSession(id, await sessionSurface());
  if (!ended) throw new AccountError("No such session.", 404);
  await audit("admin.staff_session_revoke", { actor: user.id, target: ended.userId, ip: client.ip });
  return json({ ok: true });
});
