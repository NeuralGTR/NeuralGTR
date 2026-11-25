import { handler, json, signOutHeaders } from "@/lib/server/accounts/http";

/** Signs this device out (every session cookie it sent). Chats stay in the browser either way. */
export const POST = handler(async ({ request }) => json({ ok: true }, { headers: await signOutHeaders(request) }));
