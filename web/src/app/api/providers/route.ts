import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { deleteConnection, listConnections, saveConnection } from "@/lib/server/providers/store";

/**
 * Provider connections kept in the account (docs/product/providers.md). Keys and header values go in,
 * never come back out: listings carry only the key's last four characters and header names.
 * Connections kept on a device never reach these routes.
 */
export const GET = userHandler(async ({ user }) => json({ connections: await listConnections(user.id) }));

export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`providers:${user.id}`, 30, 60_000);
  return json({ connection: await saveConnection(user.id, await body(request), client.ip) });
});

export const DELETE = userHandler(async ({ request, user, client }) => {
  await deleteConnection(user.id, new URL(request.url).searchParams.get("id") ?? "", client.ip);
  return json({ ok: true });
});
