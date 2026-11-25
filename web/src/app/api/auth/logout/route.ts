import { SESSION_COOKIE, clearCookie, handler, json, readCookie } from "@/lib/server/accounts/http";
import { endSession } from "@/lib/server/accounts/store";

/** Signs this device out. Chats stay in the browser either way. */
export const POST = handler(async ({ request }) => {
  await endSession(readCookie(request, SESSION_COOKIE));
  return json({ ok: true }, { headers: { "Set-Cookie": clearCookie(request, SESSION_COOKIE) } });
});
