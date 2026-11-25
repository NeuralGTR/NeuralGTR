import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { putMessages } from "@/lib/server/sharing/store";

type P = { id: string };

/**
 * Adds or updates your messages (`{messages: [...]}`, matched by id). The browser that sent a
 * message also streams GTR's reply here, a few times a second while it is written.
 */
export const PUT = userRoute<P>(async ({ request, user }, { id }) => {
  rateLimit(`share-write:${user.id}`, 1200, 60_000);
  const b = await body<{ messages?: unknown }>(request);
  return json({ messages: await putMessages(id, user, b.messages) });
});
