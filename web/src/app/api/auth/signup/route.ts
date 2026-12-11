import { body, handler, json, rateLimit, signInHeaders, networkOf } from "@/lib/server/accounts/http";
import { AccountError, createUser, requireHuman, sendEmailConfirmation, signIn, toPublic } from "@/lib/server/accounts/store";
import { cleanName } from "@/lib/accounts/validate";
import { LEGAL_VERSION } from "@/lib/legal";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Creates an account (open sign-up, or with an invite code) and signs it in. The person must confirm they are 18 or
 * older and agree to the Terms of Service and Privacy Policy, one box (`acceptTerms: true`); the version they agreed to
 * is kept with the account. A name is required: account emails greet the person by it (docs/product/mail.md). When the
 * bot check is on, `botCheck` is the widget's token (docs/product/accounts.md#bot-check); a new account is sent a link
 * to confirm its address (docs/product/mail.md#confirming-the-address).
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`signup:${networkOf(client.ip)}`, 5, 60 * 60_000);
  const b = await body<{ email?: unknown; name?: unknown; password?: unknown; invite?: unknown; acceptTerms?: unknown; botCheck?: unknown }>(request);
  if (!cleanName(b.name)) throw new AccountError(errorText("accounts.enterName"));
  if (b.acceptTerms !== true) throw new AccountError(errorText("accounts.acceptTerms"));
  await requireHuman(b.botCheck, client);
  const user = await createUser({ email: b.email, name: b.name, password: b.password ?? "", invite: b.invite, termsVersion: LEGAL_VERSION }, client);
  await sendEmailConfirmation(user);
  const result = await signIn(user.email, b.password, client);
  if (result.kind !== "session") return json({ user: toPublic(user) });
  return json({ user: toPublic(user) }, { headers: await signInHeaders(request, result.token) });
});
