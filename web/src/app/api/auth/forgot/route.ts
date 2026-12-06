import { body, handler, json, networkOf, rateLimit } from "@/lib/server/accounts/http";
import { requestPasswordReset } from "@/lib/server/accounts/store";

/**
 * "Forgot password?" (docs/product/mail.md#forgot-password): emails a set-password link when the address has an
 * account. The reply is the same either way.
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`forgot:${networkOf(client.ip)}`, 5, 15 * 60_000);
  const b = await body<{ email?: unknown }>(request);
  await requestPasswordReset(b.email, client);
  return json({ ok: true });
});
