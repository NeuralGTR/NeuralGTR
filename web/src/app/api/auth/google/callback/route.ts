import { safeNext } from "@/lib/accounts/client";
import {
  GOOGLE_COOKIE,
  MFA_COOKIE,
  clearCookie,
  cookie,
  currentUser,
  handler,
  networkOf,
  rateLimit,
  readCookie,
  sessionCookie,
  signInHeaders,
} from "@/lib/server/accounts/http";
import {
  AccountError,
  assertGoogleAllowed,
  completeGoogle,
  finishGoogle,
  GoogleError,
  secureSessions,
} from "@/lib/server/accounts/store";

/**
 * Google sends the browser back here (docs/product/accounts.md#google-sign-in): the code and the state, with the
 * state cookie. The code is traded once, then a known Google account signs in (with the two-step code when it is on),
 * an existing email is sent to sign in instead of being linked, and a new one is created only from the sign-up step.
 */
export const GET = handler(async ({ request, client }) => {
  rateLimit(`google:callback:${networkOf(client.ip)}`, 30, 15 * 60_000);
  const url = new URL(request.url);
  const back = (location: string, headers = new Headers()) => {
    headers.set("Location", location);
    headers.set("Cache-Control", "no-store");
    return new Response(null, { status: 302, headers });
  };
  const errorPage = (code: string) => back(`/login?google_error=${encodeURIComponent(code)}`);
  const withQuery = (path: string, key: string, value: string) => {
    const target = new URL(safeNext(path), url.origin);
    target.searchParams.set(key, value);
    return target.pathname + target.search;
  };

  if (url.searchParams.get("error")) return errorPage("denied");
  try {
    await assertGoogleAllowed();
    const { state, claims } = await finishGoogle(
      url.searchParams.get("state"),
      readCookie(request, GOOGLE_COOKIE),
      url.searchParams.get("code"),
      request,
    );
    const me = await currentUser(request);
    const outcome = await completeGoogle(state, claims, client, me ? { userId: me.user.id, sessionId: me.sessionId } : undefined);
    const clearState = clearCookie(request, GOOGLE_COOKIE);
    switch (outcome.kind) {
      case "session":
        return back(safeNext(outcome.next), await signInHeaders(request, outcome.token, [clearState]));
      case "mfa": {
        const headers = new Headers();
        headers.append("Set-Cookie", cookie(request, MFA_COOKIE, outcome.token, 600));
        headers.append("Set-Cookie", clearState);
        return back(`/login?mfa=1&next=${encodeURIComponent(safeNext(outcome.next))}`, headers);
      }
      case "linked": {
        const token = await secureSessions(outcome.userId, outcome.sessionId);
        const headers = new Headers([["Set-Cookie", clearState]]);
        if (token) headers.append("Set-Cookie", sessionCookie(request, token));
        return back(withQuery(outcome.next, "google", "linked"), headers);
      }
      case "reauth":
        return back(withQuery(outcome.next, "google", "reauth"), new Headers([["Set-Cookie", clearState]]));
      case "create": {
        const headers = new Headers([["Set-Cookie", clearState]]);
        return back(`/login?mode=signup&google=create&next=${encodeURIComponent(safeNext(outcome.next))}`, headers);
      }
    }
  } catch (e) {
    if (e instanceof GoogleError) return errorPage(e.code);
    if (e instanceof AccountError) return errorPage("failed");
    console.error(e);
    return errorPage("failed");
  }
});
