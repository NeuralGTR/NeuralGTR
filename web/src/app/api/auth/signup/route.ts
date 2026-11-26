import { body, handler, json, rateLimit, signInHeaders, networkOf } from "@/lib/server/accounts/http";
import { createUser, signIn, toPublic } from "@/lib/server/accounts/store";

/** Creates an account (open sign-up, or with an invite code) and signs it in. */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`signup:${networkOf(client.ip)}`, 5, 60 * 60_000);
  const b = await body<{ email?: unknown; name?: unknown; password?: unknown; invite?: unknown }>(request);
  const user = await createUser({ email: b.email, name: b.name, password: b.password ?? "", invite: b.invite }, client);
  const result = await signIn(user.email, b.password, client);
  if (result.kind !== "session") return json({ user: toPublic(user) });
  return json({ user: toPublic(user) }, { headers: await signInHeaders(request, result.token) });
});
