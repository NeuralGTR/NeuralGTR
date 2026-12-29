import { adminHandler, body, json } from "@/lib/server/accounts/http";
import { createInvite, listInvites } from "@/lib/server/accounts/store";

export const GET = adminHandler("invites.view", async () => json({ items: await listInvites() }));

/** A new invite code: `{note, maxUses, days}` (days empty = never expires). */
export const POST = adminHandler("invites.manage", async ({ request, user, client }) => {
  const b = await body<{ note?: unknown; maxUses?: unknown; days?: unknown }>(request);
  return json(await createInvite(user.id, b, client), { status: 201 });
});
