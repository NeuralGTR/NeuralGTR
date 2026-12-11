import { HANDOFF_BYTES_MAX, normalizeHandoffCode } from "@/lib/agent/handoff";
import { body, currentUser, handler, json, rateLimit } from "@/lib/server/accounts/http";
import { AccountError, CLI_METHOD, EXTENSION_METHOD } from "@/lib/server/accounts/store";
import { putHandoff, takeHandoff } from "@/lib/server/handoffs";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Chats continued in ngtr (docs/product/web.md#continue-in-code). POST {title, text, attachments}: a browser signed in
 * to the account (its cookie) or the browser extension (its bearer session) leaves a hand-off and gets its code. GET
 * ?code=: ngtr's own session (bearer, `ngtr login`) takes it, once. No other client may take one, so a code read off
 * the screen is no use without the account's ngtr, and ngtr's token reads nothing but what it is handed.
 */
export const POST = handler(async ({ request }) => {
  const s = await currentUser(request, { bearer: true });
  if (!s) throw new AccountError(errorText("accounts.signInFirst"), 401);
  // Bearer sessions are the extension's and ngtr's: only the extension leaves hand-offs.
  if (request.headers.has("authorization") && s.method !== EXTENSION_METHOD) throw new AccountError(errorText("handoff.notThisClient"), 403);
  rateLimit(`handoff:${s.user.id}`, 20, 60_000);
  // Checked before reading, so a body far over the limit is never held in memory.
  const size = Number(request.headers.get("content-length"));
  if (!size || size > HANDOFF_BYTES_MAX + 64 * 1024) throw new AccountError(errorText("handoff.tooBig"), 413);
  return json(putHandoff(s.user.id, await body(request)), { headers: { "cache-control": "no-store" } });
});

export const GET = handler(async ({ request }) => {
  const s = await currentUser(request, { bearer: true });
  if (!s) throw new AccountError(errorText("accounts.signInFirst"), 401);
  if (s.method !== CLI_METHOD) throw new AccountError(errorText("handoff.notThisClient"), 403);
  // Codes are 50 bits and single-use; this keeps guessing at another of the account's own codes pointless too.
  rateLimit(`handoff-take:${s.user.id}`, 20, 60_000);
  const code = normalizeHandoffCode(new URL(request.url).searchParams.get("code") ?? "");
  if (!code) throw new AccountError(errorText("handoff.notFound"), 404);
  return json(takeHandoff(s.user.id, code), { headers: { "cache-control": "no-store" } });
});
