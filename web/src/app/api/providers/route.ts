import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { getAccountSearch } from "@/lib/server/providers/search-store";
import { deleteConnection, listConnections, saveConnection } from "@/lib/server/providers/store";
import { deleteSharesOf, memberConnections } from "@/lib/server/sharing/model-shares";
import { publishSync } from "@/lib/server/sync/events";

/**
 * Provider connections kept in the account (docs/product/providers.md). Keys and header values go in,
 * never come back out: listings carry only the key's last four characters and header names.
 * Connections kept on a device never reach these routes.
 */
// `search` (kind and hint only) lets NeuralGTR Desktop's own server know to search through the account (relay.ts).
// `shared`: the shared models the account is in (docs/product/sharing.md#shared-models), without keys or addresses, so
// NeuralGTR Desktop lists them and sends their requests through the relay.
export const GET = userHandler(async ({ user }) =>
  json({
    connections: await listConnections(user.id),
    search: await getAccountSearch(user.id),
    shared: (await memberConnections(user.id).catch(() => [])).map((c) => ({ id: c.id, kind: c.kind, label: c.label, models: c.models })),
  }),
);

export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`providers:${user.id}`, 30, 60_000);
  const connection = await saveConnection(user.id, await body(request), client.ip);
  // The account's other devices read their models again (GET /api/sync/events).
  publishSync(user.id, { type: "providers" });
  return json({ connection });
});

export const DELETE = userHandler(async ({ request, user, client }) => {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  await deleteConnection(user.id, id, client.ip);
  await deleteSharesOf(user.id, id);
  publishSync(user.id, { type: "providers" });
  return json({ ok: true });
});
