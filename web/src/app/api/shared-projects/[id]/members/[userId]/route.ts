import { json, userRoute } from "@/lib/server/accounts/http";
import { removeProjectMember, requireSharedProjects } from "@/lib/server/sharing/projects";

type P = { id: string; userId: string };

/** The owner removes someone; anyone removes themselves (leaves). */
export const DELETE = userRoute<P>(async ({ user, client }, { id, userId }) => {
  requireSharedProjects();
  await removeProjectMember(id, user, userId, client);
  return json({ ok: true });
});
