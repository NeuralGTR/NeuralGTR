import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { deletePasskey, renamePasskey } from "@/lib/server/accounts/passkeys";
import { AccountError, requirePassword } from "@/lib/server/accounts/store";

/** Renames a passkey (`{name}`). */
export const PATCH = userRoute<{ id: string }>(async ({ request, user }, { id }) => {
  const b = await body<{ name?: unknown }>(request);
  return json({ passkey: await renamePasskey(user.id, id, b.name) });
});

/** Removes a passkey (password required). Remove it from the device or password manager too. */
export const DELETE = userRoute<{ id: string }>(async ({ request, user, client }, { id }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  const { password } = await body<{ password?: unknown }>(request);
  await requirePassword(user, password);
  if (!(await deletePasskey(user.id, id, client))) throw new AccountError("That passkey is already removed.", 404);
  return json({ ok: true });
});
