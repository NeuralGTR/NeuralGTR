import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { changePassword } from "@/lib/server/accounts/store";

/** Changes the password and signs out every other device. */
export const POST = userHandler(async ({ request, user, sessionId, client }) => {
  rateLimit(`reauth:${user.id}`, 10, 15 * 60_000);
  const b = await body<{ current?: unknown; next?: unknown }>(request);
  await changePassword(user.id, b.current, b.next, client, sessionId);
  return json({ ok: true });
});
