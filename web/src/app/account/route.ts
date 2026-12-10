import { accountRedirect } from "@/lib/accounts/settings-link";

/**
 * GET /account: the account lives in Settings (docs/product/accounts.md#in-settings), so this opens it there. The proxy
 * has already sent anyone without a session to sign in first. A relative address, which keeps the host it was asked on.
 */
export function GET(request: Request) {
  return new Response(null, { status: 307, headers: { Location: accountRedirect(new URL(request.url).searchParams), "Cache-Control": "private, no-store" } });
}
