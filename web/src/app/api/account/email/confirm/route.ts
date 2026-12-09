import { json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { AccountError, sendEmailConfirmation } from "@/lib/server/accounts/store";

/** Sends the account's address a new confirmation link (docs/product/mail.md#confirming-the-address). */
export const POST = userHandler(async ({ user }) => {
  rateLimit(`confirm-send:${user.id}`, 5, 60 * 60_000);
  const result = await sendEmailConfirmation(user);
  if (result === "off") throw new AccountError("This server doesn't send email.", 404);
  if (result === "recent") throw new AccountError("A link was sent less than 10 minutes ago. Check your inbox and spam folder, or try again later.", 429);
  return json({ ok: true, confirmed: result === "confirmed" });
});
