import { body, handler, json, networkOf, rateLimit } from "@/lib/server/accounts/http";
import { confirmEmail } from "@/lib/server/accounts/store";

/**
 * Uses an email confirmation link (`/login?confirm=TOKEN`, docs/product/mail.md#confirming-the-address). The page
 * posts the token, so a mail app that opens links to preview them confirms nothing. Needs no sign-in: the link is
 * the proof.
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`confirm-email:${networkOf(client.ip)}`, 30, 15 * 60_000);
  const b = await body<{ token?: unknown }>(request);
  const user = await confirmEmail(b.token, client);
  return json({ email: user.email });
});
