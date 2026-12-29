import { CHOICE_COOKIE, COOKIE_MAX_AGE_S, VISITOR_COOKIE, choiceDomain } from "@/lib/analytics/consent";
import { AccountError } from "@/lib/server/accounts/core";
import { forgetVisitor } from "@/lib/server/analytics/store";
import { body, checkOrigin, clearCookies, clientOf, errorResponse, json, networkOf, rateLimit, readCookie } from "@/lib/server/accounts/http";
import { SITE_URL } from "@/lib/site-url";

/**
 * POST /api/analytics/choice `{ on: boolean }`: turns analytics on or off for this browser
 * (docs/product/analytics.md#turning-it-off). Off sets the choice cookie (for the site's domain, so the website, the app
 * and the docs agree), clears the visitor cookie and deletes every row stored for that visitor. On removes the choice.
 */
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    rateLimit(`analytics-choice:${networkOf(clientOf(request).ip)}`, 30, 60_000);
    const { on } = await body<{ on?: unknown }>(request);
    if (typeof on !== "boolean") throw new AccountError("Send on: true or false.", 400);
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
    const https = new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https";
    const domain = choiceDomain(host, new URL(SITE_URL).host);
    // Readable by the page on purpose: the beacon checks it and sends nothing at all when it says off.
    const choice = [`${CHOICE_COOKIE}=${on ? "" : "off"}`, "Path=/", "SameSite=Lax", `Max-Age=${on ? 0 : COOKIE_MAX_AGE_S}`, ...(domain ? [`Domain=${domain}`] : []), ...(https ? ["Secure"] : [])].join("; ");
    const headers = new Headers({ "Cache-Control": "no-store" });
    headers.append("Set-Cookie", choice);
    let forgotten = 0;
    if (!on) {
      const visitor = readCookie(request, VISITOR_COOKIE);
      if (visitor) forgotten = await forgetVisitor(visitor);
      for (const line of clearCookies(request, VISITOR_COOKIE)) headers.append("Set-Cookie", line);
    }
    return json({ on, forgotten }, { headers });
  } catch (e) {
    return errorResponse(e);
  }
}
