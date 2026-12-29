import { listComputers, putComputer, removeComputer } from "@/lib/server/accounts/computers";
import { json, userHandler } from "@/lib/server/accounts/http";
import { relayOn } from "@/lib/server/relay";

/**
 * Code -> Your computers (docs/product/remote.md#pairing-through-your-account): GET lists the account's computers for a
 * browser to connect to; PUT is a signed-in NeuralGTR Desktop listing itself (its session, forwarded by the app's main
 * process); DELETE `?id=` removes one. `relay` says whether this server runs the relay the offers point at.
 */
export const GET = userHandler(async ({ user }) => json({ computers: await listComputers(user.id), relay: relayOn() }));

export const PUT = userHandler(async ({ request, user, sessionId }) => {
  await putComputer(user.id, sessionId, await request.json().catch(() => null));
  return json({ ok: true });
});

export const DELETE = userHandler(async ({ request, user }) => {
  await removeComputer(user.id, new URL(request.url).searchParams.get("id") ?? "");
  return json({ ok: true });
});
