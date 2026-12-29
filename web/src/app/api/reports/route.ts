import { body, currentUser, handler, json, rateLimit, networkOf } from "@/lib/server/accounts/http";
import { createReport } from "@/lib/server/sharing/store";

/**
 * Reports a shared chat or one message in it to the admins: a member with `chatId`, or anyone
 * holding a read-only link with `token`. `{reason, details?, messageId?}` (docs/product/sharing.md#moderation).
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`report:${networkOf(client.ip)}`, 20, 60 * 60_000);
  const b = await body(request);
  const id = await createReport(b, (await currentUser(request))?.user ?? null, client);
  return json({ ok: true, id }, { status: 201 });
});
