import { json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { AccountError, sendEmailConfirmation } from "@/lib/server/accounts/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** Sends the account's address a new confirmation link (docs/product/mail.md#confirming-the-address). */
export const POST = userHandler(async ({ user }) => {
  rateLimit(`confirm-send:${user.id}`, 5, 60 * 60_000);
  const result = await sendEmailConfirmation(user);
  if (result === "off") throw new AccountError(errorText("accounts.noMail"), 404);
  if (result === "recent") throw new AccountError(errorText("accounts.linkRecent"), 429);
  return json({ ok: true, confirmed: result === "confirmed" });
});
