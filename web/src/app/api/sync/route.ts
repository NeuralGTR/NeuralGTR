import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { publishSync } from "@/lib/server/sync/events";
import { pull, pullTexts, push, syncUsage } from "@/lib/server/sync/store";
import { OPT_IN, type SyncKind } from "@/lib/sync/types";

/**
 * Account sync (docs/product/sync.md). GET ?since=REV: changes after that revision, and usage; `code=1` includes Code
 * sessions, `prefs=1` the preferences and `kb=1` knowledge bases (OPT_IN in lib/sync/types.ts). GET ?texts=ID,ID: the
 * texts of those knowledge base documents instead.
 */
export const GET = userHandler(async ({ request, user }) => {
  rateLimit(`sync:${user.id}`, 240, 60_000);
  const params = new URL(request.url).searchParams;
  const texts = params.get("texts");
  if (texts !== null) return json(await pullTexts(user.id, texts.split(",").filter(Boolean)), { headers: { "Cache-Control": "no-store" } });
  const since = Number(params.get("since")) || 0;
  const extra = (Object.entries(OPT_IN) as [SyncKind, string][]).filter(([, param]) => params.get(param) === "1").map(([kind]) => kind);
  return json({ ...(await pull(user.id, since, extra)), usage: await syncUsage(user.id) }, { headers: { "Cache-Control": "no-store" } });
});

/** POST {changes: SyncItem[]}: saves them (the newest stamp wins); returns the refused ones. */
export const POST = userHandler(async ({ request, user }) => {
  rateLimit(`sync:${user.id}`, 240, 60_000);
  const b = await body<{ changes?: unknown }>(request);
  const res = await push(user.id, b.changes);
  // The account's other devices pull it now instead of at their next minute (GET /api/sync/events).
  publishSync(user.id, { type: "sync", rev: res.rev });
  return json(res);
});
