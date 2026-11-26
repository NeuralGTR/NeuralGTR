import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { decideDeviceLink, pendingLink } from "@/lib/server/accounts/device-links";

/** The link with this code, for the approval page (/link): the device's name and when it asked. */
export const GET = userHandler(async ({ request, user }) => {
  rateLimit(`device-approve:${user.id}`, 30, 10 * 60_000);
  return json(await pendingLink(new URL(request.url).searchParams.get("code")));
});

/** `{code, approve}`: signs the desktop app in to this account, or turns it down. */
export const POST = userHandler(async ({ request, user, client }) => {
  // Guessing someone else's code would sign their app in to the guesser's account: few tries, short-lived codes.
  rateLimit(`device-approve:${user.id}`, 30, 10 * 60_000);
  const b = await body<{ code?: unknown; approve?: unknown }>(request);
  await decideDeviceLink(b.code, b.approve === true, user, client);
  return json({ ok: true });
});
