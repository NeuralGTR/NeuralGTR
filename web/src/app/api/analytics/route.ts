import { randomBytes } from "node:crypto";
import { AccountError } from "@/lib/server/accounts/core";

import { COOKIE_MAX_AGE_S, VISITOR_COOKIE, choiceOff } from "@/lib/analytics/consent";
import { areaOf, cleanReferrer, deviceOf, isBot, parseBeacon, parseUserAgent } from "@/lib/analytics/events";
import { analyticsEnabled } from "@/lib/server/analytics/settings";
import { record } from "@/lib/server/analytics/store";
import { checkOrigin, clearCookies, clientOf, cookie, currentUser, errorResponse, locationOf, networkOf, rateLimit, readCookie } from "@/lib/server/accounts/http";
import { requestSurface } from "@/lib/server/request-surface";

/** The largest beacon taken: a pageview is a few hundred bytes. */
const MAX_BODY = 4096;

/**
 * POST /api/analytics: one pageview, page leave, app event or web vital from the page's beacon
 * (docs/product/analytics.md#how-it-counts). Always answers 204 with nothing in it, counted or not, so a page can't
 * tell from the reply whether its visitor was counted. Nothing is counted when:
 * - analytics are off on this server, or this is the desktop app's server or the admin console;
 * - the browser turned them off (the choice cookie) or sends Global Privacy Control; its visitor cookie is cleared;
 * - it's a crawler, a prefetch, or another site's page.
 */
export async function POST(request: Request) {
  const done = (headers: string[] = []) => {
    const h = new Headers({ "Cache-Control": "no-store" });
    for (const line of headers) h.append("Set-Cookie", line);
    return new Response(null, { status: 204, headers: h });
  };
  try {
    const surface = await requestSurface();
    if (!analyticsEnabled() || surface === "desktop" || surface === "admin") return done();
    checkOrigin(request);
    if (choiceOff(request.headers.get("cookie")) || request.headers.get("sec-gpc") === "1") {
      return done(readCookie(request, VISITOR_COOKIE) ? clearCookies(request, VISITOR_COOKIE) : []);
    }
    const ua = request.headers.get("user-agent") ?? "";
    if (isBot(ua) || /prefetch/i.test(request.headers.get("sec-purpose") ?? request.headers.get("purpose") ?? "")) return done();
    rateLimit(`analytics:${networkOf(clientOf(request).ip)}`, 240, 60_000);

    const text = await request.text();
    if (text.length > MAX_BODY) throw new AccountError("Too large.", 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return done();
    }
    const beacon = parseBeacon(raw);
    if (!beacon) return done();

    let visitor = readCookie(request, VISITOR_COOKIE);
    const set: string[] = [];
    if (!visitor || !/^[\w-]{22}$/.test(visitor)) {
      // Only a page starts counting a browser; a stray event before any page is dropped.
      if (beacon.kind !== "pageview") return done();
      visitor = randomBytes(16).toString("base64url");
      set.push(cookie(request, VISITOR_COOKIE, visitor, COOKIE_MAX_AGE_S));
    }
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
    const ref = beacon.kind === "pageview" ? cleanReferrer(beacon.referrer, host) : { host: "", url: "" };
    const { browser, os } = parseUserAgent(ua);
    const area = areaOf(beacon.path, surface === "docs");
    await record(beacon, {
      visitor,
      now: Date.now(),
      area,
      // Guests and signed-in people are told apart when they open the app: a yes or no, never the account.
      signedIn: beacon.kind === "pageview" && area === "app" ? (await currentUser(request)) !== null : null,
      referrerHost: ref.host,
      referrer: ref.url,
      ...locationOf(request),
      device: deviceOf(beacon.width, ua),
      browser,
      os,
    });
    return done(set);
  } catch (e) {
    // A refused origin or a full rate limit answers like everything else, but a server fault is still logged.
    if (e instanceof AccountError) return done();
    return errorResponse(e);
  }
}
