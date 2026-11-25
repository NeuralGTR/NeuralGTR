import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { AccountError, beginTotpSetup, disableTotp, enableTotp, regenerateRecoveryCodes } from "@/lib/server/accounts/store";

/**
 * Two-step verification (authenticator app codes, RFC 6238):
 * `setup` {password} -> secret + otpauth link, `enable` {code} -> recovery codes (shown once),
 * `disable` {password}, `recovery` {password} -> a fresh set of recovery codes.
 */
export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  const b = await body<{ action?: string; code?: unknown; password?: unknown }>(request);
  switch (b.action) {
    case "setup":
      return json(await beginTotpSetup(user.id, b.password));
    case "enable":
      return json({ recoveryCodes: await enableTotp(user.id, b.code, client) });
    case "disable":
      await disableTotp(user.id, b.password, client);
      return json({ ok: true });
    case "recovery":
      return json({ recoveryCodes: await regenerateRecoveryCodes(user.id, b.password, client) });
    default:
      throw new AccountError("Unknown action.");
  }
});
