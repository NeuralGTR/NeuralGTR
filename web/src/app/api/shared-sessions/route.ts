import { SESSION_SHARE_LIMITS } from "@/lib/agent/session-share";
import { translator } from "@/lib/i18n/core";
import { json, limitedBody, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { listCodeShares, shareCodeSession } from "@/lib/server/sharing/code-sessions";

const errorText = translator("errors");

/** Your Code sessions shared as links (docs/product/sharing.md#code-session-links), from the app or ngtr; `?source=<session id>`: the one made from that session. */
export const GET = userHandler(async ({ request, user }) => {
  const source = new URL(request.url).searchParams.get("source");
  return json({ items: await listCodeShares(user, source ?? undefined) });
}, { cli: true });

/** Shares a session as a link, or updates what its link shows: `{source, session}` (lib/agent/session-share.ts). */
export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`share-code:${user.id}`, 60, 60 * 60_000);
  // The session's cap, and room for the request around it.
  const b = await limitedBody<{ source?: unknown; session?: unknown }>(request, SESSION_SHARE_LIMITS.bytes + 64 * 1024, errorText("sharing.sessionTooLarge"));
  return json(await shareCodeSession(user, b, client), { status: 201 });
}, { cli: true });
