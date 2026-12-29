import { currentUser, handler, json } from "@/lib/server/accounts/http";
import { AccountError, DESKTOP_METHOD, EXTENSION_METHOD } from "@/lib/server/accounts/store";
import { keyedHash } from "@/lib/server/sharing/crypto";

/**
 * The account's browser-link key (docs/product/browser-extension.md#through-your-account): the same secret for the
 * browser extension and NeuralGTR Desktop when both are signed in to this account, so they pair over the loopback link
 * (lib/browser/link.ts) without a code. Only those two clients get it: the extension's bearer session, or the desktop
 * app's own session (its main process; the app's window can't reach this route, desktop/src/account-rules.ts). A
 * browser's cookie session is refused, so a page on this site can't read it.
 */
export const GET = handler(async ({ request }) => {
  const s = await currentUser(request, { bearer: true });
  if (!s) throw new AccountError("Sign in first.", 401);
  if (s.method !== EXTENSION_METHOD && s.method !== DESKTOP_METHOD) throw new AccountError("Only the browser extension and the desktop app use this.", 403);
  return json({ key: keyedHash("browser-link-v1", s.user.id) }, { headers: { "cache-control": "no-store" } });
});
