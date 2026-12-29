import { adminRoute, json } from "@/lib/server/accounts/http";
import { audit, revokeSessions } from "@/lib/server/accounts/store";

/** Signs the account out on every device. */
export const DELETE = adminRoute<{ id: string }>("users.manage", async ({ user, sessionId, client, target }, { id }) => {
  await target(id, "users.manage");
  const count = await revokeSessions(id, id === user.id ? sessionId : undefined);
  await audit("admin.sessions_revoke", { actor: user.id, target: id, ip: client.ip, detail: { count } });
  return json({ count });
});
