import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { getAccountSearch } from "@/lib/server/providers/search-store";
import { deleteConnection, listConnections, saveConnection } from "@/lib/server/providers/store";
import { publishSync } from "@/lib/server/sync/events";

/**
 * Provider connections kept in the account (docs/product/providers.md). Keys and header values go in,
 * never come back out: listings carry only the key's last four characters and header names.
 * Connections kept on a device never reach these routes.
 */
// `search` (kind and hint only) lets NeuralGTR Desktop's own server know to search through the account (relay.ts).
export const GET = userHandler(async ({ user }) => json({ connections: await listConnections(user.id), search: await getAccountSearch(user.id) }));

export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`providers:${user.id}`, 30, 60_000);
  const connection = await saveConnection(user.id, await body(request), client.ip);
  // The account's other devices read their models again (GET /api/sync/events).
  publishSync(user.id, { type: "providers" });
  return json({ connection });
});

export const DELETE = userHandler(async ({ request, user, client }) => {
  await deleteConnection(user.id, new URL(request.url).searchParams.get("id") ?? "", client.ip);
  publishSync(user.id, { type: "providers" });
  return json({ ok: true });
});
