import { body, json, rateLimit, rotatedHeaders, userRoute } from "@/lib/server/accounts/http";
import { deletePasskey, renamePasskey } from "@/lib/server/accounts/passkeys";
import { AccountError, requireReauth } from "@/lib/server/accounts/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** Renames a passkey (`{name}`). */
export const PATCH = userRoute<{ id: string }>(async ({ request, user }, { id }) => {
  const b = await body<{ name?: unknown }>(request);
  return json({ passkey: await renamePasskey(user.id, id, b.name) });
});

/**
 * Removes a passkey (password required). Remove it from the device or password manager too. Signs
 * out every other device (one may have signed in with it); this one gets a new session cookie.
 */
export const DELETE = userRoute<{ id: string }>(async ({ request, user, sessionId, client }, { id }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  const { password } = await body<{ password?: unknown }>(request);
  await requireReauth(user, password, sessionId);
  const { removed, token } = await deletePasskey(user.id, id, client, sessionId);
  if (!removed) throw new AccountError(errorText("passkeys.removed"), 404);
  return json({ ok: true }, { headers: rotatedHeaders(request, token) });
});
