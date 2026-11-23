import { adminRoute, json } from "@/lib/server/accounts/http";
import { audit, revokeSessions } from "@/lib/server/accounts/store";

/** Signs the account out on every device. */
export const DELETE = adminRoute<{ id: string }>(({ user, sessionId, client }, { id }) => {
  const count = revokeSessions(id, id === user.id ? sessionId : undefined);
  audit("admin.sessions_revoke", { actor: user.id, target: id, ip: client.ip, detail: { count } });
  return json({ count });
});
