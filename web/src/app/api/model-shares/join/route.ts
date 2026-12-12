import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { joinModelShare, previewInvite, requireSharedModels } from "@/lib/server/sharing/model-shares";

/**
 * An invite link to a shared model (docs/product/sharing.md#shared-models): `{token}` shows what it offers, and
 * `{token, join: true}` joins it. The token comes in the body, never the address, so it stays out of logs.
 */
export const POST = userHandler(async ({ request, user, client }) => {
  requireSharedModels();
  // Few people open many invites; a guesser would.
  rateLimit(`model-share-join:${user.id}`, 30, 60 * 60_000);
  const b = await body<{ token?: unknown; join?: unknown }>(request);
  if (b.join === true) return json({ share: await joinModelShare(user, b.token, client) });
  return json({ invite: await previewInvite(user, b.token) });
});
