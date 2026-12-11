import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { addProjectMember, requireSharedProjects } from "@/lib/server/sharing/projects";

type P = { id: string };

/** Owner only: adds someone by the email of their account (`{email}`). */
export const POST = userRoute<P>(async ({ request, user, client }, { id }) => {
  requireSharedProjects();
  // Shares the chat members' limit, which also keeps this from being used to find out which emails have accounts.
  rateLimit(`share-member:${user.id}`, 30, 60 * 60_000);
  const { email } = await body<{ email?: unknown }>(request);
  return json({ members: await addProjectMember(id, user, email, client) });
});
