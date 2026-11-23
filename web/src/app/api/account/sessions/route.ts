import { json, userHandler } from "@/lib/server/accounts/http";
import { audit, revokeSessions } from "@/lib/server/accounts/store";

/** Signs out every other device. */
export const DELETE = userHandler(({ user, sessionId, client }) => {
  const count = revokeSessions(user.id, sessionId);
  audit("account.sessions_revoke", { actor: user.id, target: user.id, ip: client.ip, detail: { count } });
  return json({ count });
});
