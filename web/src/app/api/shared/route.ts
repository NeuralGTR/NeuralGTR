import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { createShared, listShared } from "@/lib/server/sharing/store";

/** Your shared chats: the ones you shared and the ones you were added to (docs/product/sharing.md). */
export const GET = userHandler(async ({ user }) => json({ items: await listShared(user) }));

/** Shares a chat: `{title, messages}` are copied to the server (encrypted), with you as the owner; `project` shares it with a shared project's people. */
export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`share-create:${user.id}`, 30, 60 * 60_000);
  const b = await body<{ title?: unknown; messages?: unknown; project?: unknown }>(request);
  return json(await createShared(user, b, client), { status: 201 });
});
