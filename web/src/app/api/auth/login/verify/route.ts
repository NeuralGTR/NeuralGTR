import { MFA_COOKIE, body, clearCookie, handler, json, rateLimit, readCookie, signInHeaders, networkOf } from "@/lib/server/accounts/http";
import { AccountError, completeMfa, toPublic } from "@/lib/server/accounts/store";

/** Second sign-in step: a 6-digit code from the authenticator app, or a recovery code. */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`mfa:${networkOf(client.ip)}`, 20, 15 * 60_000);
  const challenge = readCookie(request, MFA_COOKIE);
  if (!challenge) throw new AccountError("That sign-in expired. Start again.", 401);
  const { code } = await body<{ code?: unknown }>(request);
  const { token, user } = await completeMfa(challenge, code, client);
  return json({ user: toPublic(user) }, { headers: await signInHeaders(request, token, [clearCookie(request, MFA_COOKIE)]) });
});
