import { body, handler, json, rateLimit, networkOf } from "@/lib/server/accounts/http";
import { AccountError, resetPassword, resetTokenUser } from "@/lib/server/accounts/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** Checks a set-password link: which account it is for. */
export const GET = handler(async ({ request, client }) => {
  rateLimit(`reset:${networkOf(client.ip)}`, 30, 15 * 60_000);
  const user = await resetTokenUser(new URL(request.url).searchParams.get("token"));
  if (!user) throw new AccountError(errorText("accounts.adminLinkUsed"), 410);
  return json({ email: user.email });
});

/** Uses a set-password link (from an admin): sets the password and signs every device out. */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`reset:${networkOf(client.ip)}`, 30, 15 * 60_000);
  const b = await body<{ token?: unknown; password?: unknown }>(request);
  await resetPassword(b.token, b.password, client);
  return json({ ok: true });
});
