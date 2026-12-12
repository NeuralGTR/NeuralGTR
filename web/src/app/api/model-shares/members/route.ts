import { json, userHandler } from "@/lib/server/accounts/http";
import { removeShareMember, requireSharedModels } from "@/lib/server/sharing/model-shares";

/** `?share=&user=`: the owner takes someone out. `?share=` alone: you leave a share you are in. */
export const DELETE = userHandler(async ({ request, user, client }) => {
  requireSharedModels();
  const q = new URL(request.url).searchParams;
  await removeShareMember(user, q.get("share"), q.get("user"), client);
  return json({ ok: true });
});
