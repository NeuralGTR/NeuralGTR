import { json, userRoute } from "@/lib/server/accounts/http";
import { deleteMessage } from "@/lib/server/sharing/store";

type P = { id: string; messageId: string };

/** Removes a message: its author or the chat's owner. */
export const DELETE = userRoute<P>(({ user }, { id, messageId }) => {
  deleteMessage(id, user, messageId);
  return json({ ok: true });
});
