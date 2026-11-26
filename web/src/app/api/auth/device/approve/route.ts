import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { decideDeviceLink } from "@/lib/server/accounts/device-links";

/**
 * `{port, state, challenge, name, approve}` from /link: signs NeuralGTR Desktop in to this account, or turns it down.
 * Answers `{redirect}`, the app's loopback address on this computer, with a one-time code or `error=denied`.
 */
export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`device-approve:${user.id}`, 30, 10 * 60_000);
  const b = await body<{ port?: unknown; state?: unknown; challenge?: unknown; name?: unknown; approve?: unknown }>(request);
  return json(await decideDeviceLink(b, b.approve === true, user, client));
});
