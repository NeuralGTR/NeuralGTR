import { body, handler, json, rateLimit } from "@/lib/server/accounts/http";
import { pollDeviceLink } from "@/lib/server/accounts/device-links";

/**
 * The desktop app's poll: `{status: "pending" | "denied"}`, or `{status: "approved", token, user}` once, where `token`
 * is a product session the app sends as its session cookie. 410 when the link ended.
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`device-poll:ip:${client.ip}`, 120, 60_000);
  const b = await body<{ deviceCode?: unknown }>(request);
  return json(await pollDeviceLink(b.deviceCode, client));
});
