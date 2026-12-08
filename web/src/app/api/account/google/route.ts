import { safeNext } from "@/lib/accounts/client";
import { GOOGLE_COOKIE, body, cookie, json, rateLimit, rotatedHeaders, userHandler } from "@/lib/server/accounts/http";
import {
  AccountError,
  assertGoogleAllowed,
  requireReauth,
  startGoogle,
  unlinkGoogle,
} from "@/lib/server/accounts/store";

/**
 * Connecting and disconnecting Google (docs/product/accounts.md#google-sign-in):
 * `{action: "link"}` (with the password, so a borrowed session can't add its own way in) returns the authorize URL;
 * `{action: "reauth"}` confirms the owner with Google for a passwordless account; DELETE disconnects.
 */
export const POST = userHandler(async ({ request, user, sessionId }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  await assertGoogleAllowed();
  const b = await body<{ action?: string; password?: unknown; next?: unknown }>(request);
  if (b.action !== "link" && b.action !== "reauth") throw new AccountError("Unknown action.");
  if (b.action === "link") await requireReauth(user, b.password, sessionId);
  const next = safeNext(typeof b.next === "string" ? b.next : "/account?section=security");
  const { url, token } = await startGoogle(b.action, { userId: user.id, next }, request);
  return json({ url }, { headers: { "Set-Cookie": cookie(request, GOOGLE_COOKIE, token, 600) } });
});

/** Disconnects Google. Refused without a password (it confirms sensitive changes later); other devices are signed out. */
export const DELETE = userHandler(async ({ request, user, sessionId, client }) => {
  rateLimit(`reauth:${user.id}`, 20, 15 * 60_000);
  await assertGoogleAllowed();
  const b = await body<{ password?: unknown }>(request);
  const { token } = await unlinkGoogle(user.id, b.password, client, sessionId);
  return json({ ok: true }, { headers: rotatedHeaders(request, token) });
});
