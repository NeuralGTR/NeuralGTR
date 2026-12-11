import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { createSharedProject, listSharedProjects, requireSharedProjects } from "@/lib/server/sharing/projects";

/** Your shared projects, with what they share (docs/product/sharing.md#shared-projects). */
export const GET = userHandler(async ({ user }) => {
  requireSharedProjects();
  return json({ items: await listSharedProjects(user) });
});

/** Shares a project: `{project: {name, description, instructions, files}}` is stored encrypted, with you as the owner. */
export const POST = userHandler(async ({ request, user, client }) => {
  requireSharedProjects();
  rateLimit(`project-create:${user.id}`, 20, 60 * 60_000);
  const b = await body<{ project?: unknown }>(request);
  return json(await createSharedProject(user, b.project, client), { status: 201 });
});
