import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { deleteAccountSearch, getAccountSearch, saveAccountSearch } from "@/lib/server/providers/search-store";
import { publishSync } from "@/lib/server/sync/events";

/**
 * The search engine kept in the account (docs/product/search.md#search-backends). The key or address goes in, never
 * comes back out: GET gives only its kind and a hint. Saving or removing it tells the account's other devices.
 */
export const GET = userHandler(async ({ user }) => json({ search: await getAccountSearch(user.id) }, { headers: { "Cache-Control": "no-store" } }));

export const PUT = userHandler(async ({ request, user, client }) => {
  rateLimit(`providers:${user.id}`, 30, 60_000);
  const search = await saveAccountSearch(user.id, await body(request), client.ip);
  publishSync(user.id, { type: "providers" });
  return json({ search });
});

export const DELETE = userHandler(async ({ user, client }) => {
  await deleteAccountSearch(user.id, client.ip);
  publishSync(user.id, { type: "providers" });
  return json({ ok: true });
});
