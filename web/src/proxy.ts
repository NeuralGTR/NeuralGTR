import { NextResponse, type NextRequest } from "next/server";

import { DESKTOP_HEADER, adminHeaders, desktopRequestAllowed, isAsset, routeFor, surface } from "@/lib/surface";

/**
 * Runs before every page and route (docs/operations/services.md, docs/product/accounts.md):
 * 0. On the desktop surface, answers only the desktop app's own window (`desktopRequestAllowed`).
 * 1. Keeps each surface to its own routes (`NEURALGTR_SURFACE`): the product host answers 404 for
 *    the admin console and its API, and the admin host answers 404 for everything but the console,
 *    sign-in and the admin API.
 * 2. Optimistic sign-in redirects. It only looks for the session cookie; the real checks (is the
 *    session valid, is this an admin) run in every route handler.
 *    - /account and /admin (the admin host's /) without a session cookie go to /login.
 *    - With `NEURALGTR_ACCOUNTS=required`, so does the app itself (/app and below). The website at / stays open.
 */
export function proxy(request: NextRequest) {
  const s = surface();
  const { pathname, search } = request.nextUrl;
  // Public files (icons, brand images) need no secret: Next's image optimizer fetches them without the header.
  if (s === "desktop" && !isAsset(pathname) && !desktopRequestAllowed(request.headers.get("host"), request.headers.get(DESKTOP_HEADER))) {
    return new NextResponse("Forbidden", { status: 403, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  }
  const route = routeFor(s, pathname);
  if (route.action === "404") {
    return new NextResponse("Not found", { status: 404, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  }
  if (route.action === "redirect") {
    const url = request.nextUrl.clone();
    url.pathname = route.to;
    return NextResponse.redirect(url, 308);
  }
  const page = route.action === "rewrite" ? route.to : pathname;
  const withHeaders = (res: NextResponse) => {
    if (s === "admin" && !pathname.startsWith("/_next/")) for (const [k, v] of Object.entries(adminHeaders())) res.headers.set(k, v);
    return res;
  };

  const mode = process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase();
  const needsAccount =
    mode !== "off" &&
    // `__Host-ngtr_session` on HTTPS, `ngtr_session` on http (lib/server/accounts/http.ts)
    !request.cookies.has("__Host-ngtr_session") &&
    !request.cookies.has("ngtr_session") &&
    (page.startsWith("/account") || page.startsWith("/admin") || (mode === "required" && (page === "/app" || page.startsWith("/app/"))));
  if (needsAccount) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // After signing in, safeNext's default is the chat already.
    url.search = pathname === "/app" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return withHeaders(NextResponse.redirect(url));
  }
  if (route.action === "rewrite") {
    const url = request.nextUrl.clone();
    url.pathname = route.to;
    return withHeaders(NextResponse.rewrite(url));
  }
  return withHeaders(NextResponse.next());
}

// Every path except Next's build assets: the surface rules cover pages and API routes alike.
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
