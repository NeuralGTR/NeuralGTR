import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { pull, push, syncUsage } from "@/lib/server/sync/store";

/** Account sync (docs/product/sync.md). GET ?since=REV: changes after that revision, and usage. */
export const GET = userHandler(async ({ request, user }) => {
  rateLimit(`sync:${user.id}`, 240, 60_000);
  const since = Number(new URL(request.url).searchParams.get("since")) || 0;
  return json({ ...(await pull(user.id, since)), usage: await syncUsage(user.id) }, { headers: { "Cache-Control": "no-store" } });
});

/** POST {changes: SyncItem[]}: saves them (the newest stamp wins); returns the refused ones. */
export const POST = userHandler(async ({ request, user }) => {
  rateLimit(`sync:${user.id}`, 240, 60_000);
  const b = await body<{ changes?: unknown }>(request);
  return json(await push(user.id, b.changes));
});
