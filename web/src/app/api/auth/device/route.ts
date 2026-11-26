import { body, handler, json, rateLimit } from "@/lib/server/accounts/http";
import { startDeviceLink } from "@/lib/server/accounts/device-links";

/**
 * NeuralGTR Desktop starts signing in (docs/product/desktop.md#signing-in): a device code to poll with and a user code
 * to show. The app then opens /link?code=<user code> in the browser.
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`device-link:ip:${client.ip}`, 10, 10 * 60_000);
  const b = await body<{ name?: unknown }>(request);
  return json(await startDeviceLink(b.name, client));
});
