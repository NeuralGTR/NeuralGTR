import { body, json, rateLimit, rotatedHeaders, userHandler } from "@/lib/server/accounts/http";
import { changeEmail, toPublic } from "@/lib/server/accounts/store";

/** Changes the sign-in email (password required). Signs out every other device; this one gets a new session cookie. */
export const POST = userHandler(async ({ request, user, sessionId, client }) => {
  rateLimit(`reauth:${user.id}`, 10, 15 * 60_000);
  const b = await body<{ email?: unknown; password?: unknown }>(request);
  const { user: updated, token } = await changeEmail(user.id, b.email, b.password, client, sessionId);
  return json({ user: toPublic(updated) }, { headers: rotatedHeaders(request, token) });
});
