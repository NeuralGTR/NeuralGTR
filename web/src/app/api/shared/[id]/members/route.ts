import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { addMember } from "@/lib/server/sharing/store";

type P = { id: string };

/** Owner only: adds someone by the email of their account (`{email}`). */
export const POST = userRoute<P>(async ({ request, user, client }, { id }) => {
  // Also keeps this from being used to find out which emails have accounts.
  rateLimit(`share-member:${user.id}`, 30, 60 * 60_000);
  const { email } = await body<{ email?: unknown }>(request);
  return json({ members: await addMember(id, user, email, client) });
});
