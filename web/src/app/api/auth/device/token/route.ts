import { body, handler, json, rateLimit, networkOf } from "@/lib/server/accounts/http";
import { redeemDeviceLink } from "@/lib/server/accounts/device-links";

/**
 * The desktop app trades `{code, verifier}` for `{token, user}`, where `token` is a product session it sends as its
 * session cookie (docs/product/desktop.md#signing-in), or the browser extension as its bearer token
 * (docs/product/browser-extension.md#signing-in). A code works once; 410 when it ended or the verifier is wrong. Any
 * origin: the extension calls this from its own, and the body (code and verifier) is the only proof it reads.
 */
export const POST = handler(async ({ request, client }) => {
  rateLimit(`device-token:ip:${networkOf(client.ip)}`, 30, 60_000);
  const b = await body<{ code?: unknown; verifier?: unknown }>(request);
  return json(await redeemDeviceLink(b.code, b.verifier, client));
}, { anyOrigin: true });
