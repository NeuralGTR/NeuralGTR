import { MFA_COOKIE, body, cookie, handler, json, rateLimit, signInHeaders, networkOf } from "@/lib/server/accounts/http";
import { normalizeEmail } from "@/lib/accounts/validate";
import { signIn, toPublic } from "@/lib/server/accounts/store";

/**
 * Email + password. Returns the user and a session cookie, or `{mfa: true}` with a 10-minute
 * challenge cookie when two-step verification is on (then POST /api/auth/login/verify).
 */
export const POST = handler(async ({ request, client }) => {
  const b = await body<{ email?: unknown; password?: unknown }>(request);
  // Per address and per IP: slows guessing one password and spraying many accounts.
  rateLimit(`login:ip:${networkOf(client.ip)}`, 30, 15 * 60_000);
  rateLimit(`login:email:${normalizeEmail(b.email) ?? "?"}`, 10, 15 * 60_000);
  const result = await signIn(b.email, b.password, client);
  if (result.kind === "mfa") {
    return json({ mfa: true }, { headers: { "Set-Cookie": cookie(request, MFA_COOKIE, result.token, 600) } });
  }
  return json({ user: toPublic(result.user) }, { headers: await signInHeaders(request, result.token) });
});
