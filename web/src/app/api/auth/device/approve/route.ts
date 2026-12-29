import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { decideDeviceLink } from "@/lib/server/accounts/device-links";

/**
 * `{port | extension, state, challenge, name, approve}` from /link: signs NeuralGTR Desktop (or the browser extension) in
 * to this account, or turns it down. Answers `{redirect}`, the app's loopback address on this computer (or the
 * extension's own redirect address), with a one-time code or `error=denied`.
 */
export const POST = userHandler(async ({ request, user, client }) => {
  rateLimit(`device-approve:${user.id}`, 30, 10 * 60_000);
  const b = await body<{ port?: unknown; client?: unknown; extension?: unknown; state?: unknown; challenge?: unknown; name?: unknown; approve?: unknown }>(request);
  return json(await decideDeviceLink(b, b.approve === true, user, client));
});
