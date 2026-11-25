import { json, userHandler } from "@/lib/server/accounts/http";
import { audit, revokeSessions } from "@/lib/server/accounts/store";

/** Signs out every other device. */
export const DELETE = userHandler(async ({ user, sessionId, client }) => {
  const count = await revokeSessions(user.id, sessionId);
  await audit("account.sessions_revoke", { actor: user.id, target: user.id, ip: client.ip, detail: { count } });
  return json({ count });
});
