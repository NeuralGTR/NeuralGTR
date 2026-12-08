import { NextResponse, type NextRequest } from "next/server";

import { isDocsHost } from "@/lib/docs/url";
import { DESKTOP_HEADER, SURFACE_HEADER, adminHeaders, desktopRequestAllowed, hostSurface, isAsset, routeFor, surface } from "@/lib/surface";

/**
 * Runs before every page and route (docs/operations/services.md, docs/product/accounts.md):
 * 0. On the desktop surface, answers only the desktop app's own window (`desktopRequestAllowed`).
 * 1. Keeps each surface to its own routes (`NEURALGTR_SURFACE`): the product host answers 404 for
 *    the admin console and its API, and the admin host answers 404 for everything but the console,
 *    sign-in and the admin API. A product process answering for the docs host (`NEURALGTR_DOCS_URL`, or
 *    `docs.localhost`) serves it as the docs surface (docs/product/docs-site.md#serving), and one answering for the
 *    console's host (`NEURALGTR_ADMIN_URL`, or `admin.localhost`) as the admin surface. The surface goes on to the
 *    route as `SURFACE_HEADER`, replacing any copy the client sent, so sessions and admin checks follow the host.
 * 2. Optimistic sign-in redirects. It only looks for the session cookie; the real checks (is the
 *    session valid, is this an admin) run in every route handler.
 *    - /account and /admin (the admin host's /) without a session cookie go to /login.
 *    - With `NEURALGTR_ACCOUNTS=required`, so does the app itself (/app and below). The website at / stays open.
 */
const DOCS_PAGE_CACHE = "public, max-age=0, s-maxage=600, stale-while-revalidate=86400";

export function proxy(request: NextRequest) {
  const s = hostSurface(surface(), request.headers.get("host"), isDocsHost);
  // What the route handlers see: the client's own copy of the header is never passed on.
  const upstream = new Headers(request.headers);
  upstream.set(SURFACE_HEADER, s);
  const forward = { request: { headers: upstream } };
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
    if (/^https?:\/\//.test(route.to)) return NextResponse.redirect(`${route.to}${search}`, 308);
    const url = request.nextUrl.clone();
    url.pathname = route.to;
    return NextResponse.redirect(url, 308);
  }
  const page = route.action === "rewrite" ? route.to : pathname;
  const withHeaders = (res: NextResponse) => {
    if (s === "admin" && !pathname.startsWith("/_next/")) for (const [k, v] of Object.entries(adminHeaders())) res.headers.set(k, v);
    // The docs host's pages are the same for everyone, like the website's (next.config.ts lists those by path, which
    // can't tell this host's /local-models from the website's): a CDN may keep them 10 minutes.
    if (s === "docs" && route.action === "rewrite" && !page.includes(".")) res.headers.set("Cache-Control", DOCS_PAGE_CACHE);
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
    return withHeaders(NextResponse.rewrite(url, forward));
  }
  return withHeaders(NextResponse.next(forward));
}

// Every path except Next's build assets: the surface rules cover pages and API routes alike.
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
