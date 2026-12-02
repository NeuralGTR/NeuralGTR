import { deviceName } from "@/lib/accounts/client";
import { PASSKEY_COOKIE, body, clearCookie, cookie, json, rateLimit, readCookie, userHandler } from "@/lib/server/accounts/http";
import { finishRegistration, listPasskeys, registrationOptions, relyingParty } from "@/lib/server/accounts/passkeys";
import { AccountError, requireReauth } from "@/lib/server/accounts/store";

/** The account's passkeys (names and dates only). */
export const GET = userHandler(async ({ user }) => json({ passkeys: await listPasskeys(user.id) }));

/**
 * Adds a passkey: `{action: "options", password}` (the password, so a borrowed session can't add its
 * own way in) returns the options for `navigator.credentials.create` and a 5-minute challenge cookie;
 * `{action: "verify", response, name?}` checks the browser's answer and saves the passkey.
 */
export const POST = userHandler(async ({ request, user, sessionId, client }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  const b = await body<{ action?: string; password?: unknown; response?: unknown; name?: unknown }>(request);
  const rp = relyingParty(request);
  if (b.action === "options") {
    await requireReauth(user, b.password, sessionId);
    const { options, token } = await registrationOptions(user, rp);
    return json({ options }, { headers: { "Set-Cookie": cookie(request, PASSKEY_COOKIE, token, 300) } });
  }
  if (b.action !== "verify") throw new AccountError("Unknown action.");
  const name = typeof b.name === "string" && b.name.trim() ? b.name : deviceName(client.userAgent);
  const passkey = await finishRegistration(user, readCookie(request, PASSKEY_COOKIE), b.response, rp, name, client);
  return json({ passkey }, { headers: { "Set-Cookie": clearCookie(request, PASSKEY_COOKIE) } });
});
