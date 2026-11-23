import { json, userRoute } from "@/lib/server/accounts/http";
import { removeMember } from "@/lib/server/sharing/store";

type P = { id: string; userId: string };

/** The owner removes someone, or you leave (your own id). */
export const DELETE = userRoute<P>(({ user, client }, { id, userId }) => {
  removeMember(id, user, userId, client);
  return json({ ok: true });
});
