import { PASSKEY_COOKIE, body, clearCookie, cookie, handler, json, rateLimit, readCookie, sessionCookie } from "@/lib/server/accounts/http";
import { authenticationOptions, finishAuthentication, relyingParty } from "@/lib/server/accounts/passkeys";
import { AccountError, toPublic } from "@/lib/server/accounts/store";

/**
 * Passkey sign-in (docs/accounts.md#passkeys): `{action: "options"}` returns the options for
 * `navigator.credentials.get` and a 5-minute challenge cookie; `{action: "verify", response}` checks
 * the browser's answer and signs in. A passkey is a strong sign-in, so no two-step code follows.
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`passkey:ip:${client.ip}`, 30, 15 * 60_000);
  const b = await body<{ action?: string; response?: unknown }>(request);
  const rp = relyingParty(request);
  if (b.action === "options") {
    const { options, token } = await authenticationOptions(rp);
    return json({ options }, { headers: { "Set-Cookie": cookie(request, PASSKEY_COOKIE, token, 300) } });
  }
  if (b.action !== "verify") throw new AccountError("Unknown action.");
  const challenge = readCookie(request, PASSKEY_COOKIE);
  const headers = new Headers();
  headers.append("Set-Cookie", clearCookie(request, PASSKEY_COOKIE));
  try {
    const { token, user } = await finishAuthentication(challenge, b.response, rp, client);
    headers.append("Set-Cookie", sessionCookie(request, token));
    return json({ user: toPublic(user) }, { headers });
  } catch (e) {
    if (e instanceof AccountError) {
      return json({ error: e.message }, { status: e.status, headers });
    }
    throw e;
  }
});
