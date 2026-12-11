import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { deleteSharedProject, getSharedProject, requireSharedProjects, updateSharedProject } from "@/lib/server/sharing/projects";

type P = { id: string };

/** The project with its people (members only). */
export const GET = userRoute<P>(async ({ user }, { id }) => {
  requireSharedProjects();
  return json(await getSharedProject(id, user));
});

/** Anyone in it: replaces what it shares (`{project}`); the last change wins. */
export const PATCH = userRoute<P>(async ({ request, user }, { id }) => {
  requireSharedProjects();
  rateLimit(`project-update:${user.id}`, 300, 60 * 60_000);
  const b = await body<{ project?: unknown }>(request);
  return json(await updateSharedProject(id, user, b.project));
});

/** Owner only: deletes it for everyone. */
export const DELETE = userRoute<P>(async ({ user, client }, { id }) => {
  requireSharedProjects();
  await deleteSharedProject(id, user, client);
  return json({ ok: true });
});
