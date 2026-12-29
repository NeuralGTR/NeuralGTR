import { body, json, rateLimit, rotatedHeaders, userHandler } from "@/lib/server/accounts/http";
import { AccountError, beginTotpSetup, disableTotp, enableTotp, regenerateRecoveryCodes } from "@/lib/server/accounts/store";

/**
 * Two-step verification (authenticator app codes, RFC 6238):
 * `setup` {password} -> secret + otpauth link, `enable` {code} -> recovery codes (shown once),
 * `disable` {password}, `recovery` {password} -> a fresh set of recovery codes. Turning it on or off
 * signs out every other device and gives this one a new session cookie.
 */
export const POST = userHandler(async ({ request, user, sessionId, client }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  const b = await body<{ action?: string; code?: unknown; password?: unknown }>(request);
  switch (b.action) {
    case "setup":
      return json(await beginTotpSetup(user.id, b.password, sessionId));
    case "enable": {
      const { codes, token } = await enableTotp(user.id, b.code, client, sessionId);
      return json({ recoveryCodes: codes }, { headers: rotatedHeaders(request, token) });
    }
    case "disable":
      return json({ ok: true }, { headers: rotatedHeaders(request, await disableTotp(user.id, b.password, client, sessionId)) });
    case "recovery":
      return json({ recoveryCodes: await regenerateRecoveryCodes(user.id, b.password, client, sessionId) });
    default:
      throw new AccountError("Unknown action.");
  }
});
