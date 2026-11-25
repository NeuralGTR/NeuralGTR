import { MFA_COOKIE, body, clearCookie, handler, json, rateLimit, readCookie, sessionCookie } from "@/lib/server/accounts/http";
import { AccountError, completeMfa, toPublic } from "@/lib/server/accounts/store";

/** Second sign-in step: a 6-digit code from the authenticator app, or a recovery code. */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`mfa:${client.ip}`, 20, 15 * 60_000);
  const challenge = readCookie(request, MFA_COOKIE);
  if (!challenge) throw new AccountError("That sign-in expired. Start again.", 401);
  const { code } = await body<{ code?: unknown }>(request);
  const { token, user } = await completeMfa(challenge, code, client);
  const headers = new Headers();
  headers.append("Set-Cookie", sessionCookie(request, token));
  headers.append("Set-Cookie", clearCookie(request, MFA_COOKIE));
  return json({ user: toPublic(user) }, { headers });
});
