import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { createModelShare, deleteModelShare, joinedShares, ownedShares, requireSharedModels, updateModelShare } from "@/lib/server/sharing/model-shares";

/** The connections you share and the shared models you are in (docs/product/sharing.md#shared-models). */
export const GET = userHandler(async ({ user }) => {
  requireSharedModels();
  const [owned, joined] = await Promise.all([ownedShares(user.id), joinedShares(user.id)]);
  return json({ owned, joined });
});

/** Shares one of your account's connections: `{connection, name, models, perDay, maxMembers}`. */
export const POST = userHandler(async ({ request, user, client }) => {
  requireSharedModels();
  rateLimit(`model-share-create:${user.id}`, 20, 60 * 60_000);
  return json({ share: await createModelShare(user, await body(request), client) }, { status: 201 });
});

/** Changes a share: `{id, name?, models?, perDay?, maxMembers?, link?: "new" | "off"}`. */
export const PATCH = userHandler(async ({ request, user, client }) => {
  requireSharedModels();
  rateLimit(`model-share-edit:${user.id}`, 60, 60_000);
  return json({
    share: await updateModelShare(user, await body(request), client),
  });
});

/** Stops sharing: everyone in it loses the models at once. */
export const DELETE = userHandler(async ({ request, user, client }) => {
  requireSharedModels();
  await deleteModelShare(user, new URL(request.url).searchParams.get("id"), client);
  return json({ ok: true });
});
