import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { changeEmail, toPublic } from "@/lib/server/accounts/store";

/** Changes the sign-in email (password required). */
export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`reauth:${user.id}`, 10, 15 * 60_000);
  const b = await body<{ email?: unknown; password?: unknown }>(request);
  return json({ user: toPublic(await changeEmail(user.id, b.email, b.password, client)) });
});
