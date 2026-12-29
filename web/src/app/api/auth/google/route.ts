import { safeNext } from "@/lib/accounts/client";
import { GOOGLE_COOKIE, cookie, handler, networkOf, rateLimit } from "@/lib/server/accounts/http";
import { assertGoogleAllowed, startGoogle } from "@/lib/server/accounts/store";

/**
 * Starts "Continue with Google" (docs/product/accounts.md#google-sign-in): a full-page 302 to Google's consent
 * screen with a 10-minute httpOnly state cookie. `intent=signup` creates an account, and only with the Terms
 * agreed (`acceptTerms=1`); `intent=signin` (the default) opens an existing one. `next` is a same-site path.
 */
export const GET = handler(async ({ request, client }) => {
  rateLimit(`google:ip:${networkOf(client.ip)}`, 30, 15 * 60_000);
  await assertGoogleAllowed();
  const url = new URL(request.url);
  const intent = url.searchParams.get("intent") === "signup" ? "signup" : "signin";
  const next = safeNext(url.searchParams.get("next"));
  const invite = url.searchParams.get("invite") ?? "";
  const acceptTerms = url.searchParams.get("acceptTerms") === "1";
  const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  if (intent === "signup" && !acceptTerms) {
    return redirect(`/login?mode=signup&google_error=terms&next=${encodeURIComponent(next)}`);
  }
  const { url: authorize, token } = await startGoogle(intent, { next, invite, acceptTerms }, request);
  return new Response(null, {
    status: 302,
    headers: { Location: authorize, "Set-Cookie": cookie(request, GOOGLE_COOKIE, token, 600), "Cache-Control": "no-store" },
  });
});
