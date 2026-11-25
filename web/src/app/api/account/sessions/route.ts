import { json, signOutHeaders, userHandler } from "@/lib/server/accounts/http";
import { audit, revokeSessions } from "@/lib/server/accounts/store";

/**
 * Signs out every other device; with `?everywhere=1`, this one too ("Sign out everywhere": the
 * response deletes this browser's cookie).
 */
export const DELETE = userHandler(async ({ request, user, sessionId, client }) => {
  const everywhere = new URL(request.url).searchParams.get("everywhere") === "1";
  const count = await revokeSessions(user.id, everywhere ? undefined : sessionId);
  await audit("account.sessions_revoke", { actor: user.id, target: user.id, ip: client.ip, detail: { count, ...(everywhere ? { everywhere } : {}) } });
  return json({ count }, everywhere ? { headers: await signOutHeaders(request) } : {});
});
