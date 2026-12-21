import { NextResponse, type NextRequest } from "next/server";

import { isDocsHost } from "@/lib/docs/url";
import { LOCALE_COOKIE, negotiateLocale } from "@/lib/i18n/locale";
import { arrivalLocale, isAppPage, isPagePath, localePath, splitLocale } from "@/lib/i18n/routing";
import { DEFAULT_LOCALE } from "@/messages/locales";
import { DESKTOP_HEADER, DESKTOP_LANGUAGE_HEADER, SURFACE_HEADER, adminHeaders, desktopRequestAllowed, hostSurface, isAsset, routeFor, surface } from "@/lib/surface";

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
 * 3. Picks each page's language (lib/i18n/routing.ts) and rewrites it to that locale's prerendered copy under
 *    `app/[locale]/`: the website and docs from the address (`/de/features`), the app's pages from the saved choice.
 *    A visitor arriving at a website or docs page's English address from elsewhere is sent to their own language's
 *    address first (`arrivalLocale`, docs/product/i18n.md#choosing-the-language).
 */
/**
 * The request's address, to build rewrites and redirects from: `request.url`, not `request.nextUrl`, which always
 * calls a loopback host `localhost`. The desktop app's server is bound to 127.0.0.1 and built with
 * `skipProxyUrlNormalize` (next.config.ts), so `request.url` keeps 127.0.0.1 and a rewrite stays on the server's own
 * address. Elsewhere `request.url` is the same address as `request.nextUrl`.
 */
const here = (request: NextRequest) => new URL(request.url);

const DOCS_PAGE_CACHE = "public, max-age=0, s-maxage=600, stale-while-revalidate=86400";

export function proxy(request: NextRequest) {
  const s = hostSurface(surface(), request.headers.get("host"), isDocsHost);
  // What the route handlers see: the client's own copy of the header is never passed on.
  const upstream = new Headers(request.headers);
  upstream.set(SURFACE_HEADER, s);
  const forward = { request: { headers: upstream } };
  const { search } = request.nextUrl;
  // A language prefix comes off first: the surface rules below know each page by its English address.
  const split = splitLocale(request.nextUrl.pathname);
  const urlLocale = isPagePath(split.rest) ? split.locale : null;
  const pathname = urlLocale ? split.rest : request.nextUrl.pathname;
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
    const url = here(request);
    url.pathname = urlLocale && !isAppPage(route.to) ? localePath(urlLocale, route.to) : route.to;
    return NextResponse.redirect(url, 308);
  }
  const page = route.action === "rewrite" ? route.to : pathname;
  // The app's pages (and every page of the desktop app and the admin console) keep one address in every language.
  const appLike = s === "desktop" || s === "admin" || isAppPage(page);
  if (urlLocale && (urlLocale === DEFAULT_LOCALE || appLike)) {
    // English has no prefix, and the app has none at all: /en/features → /features, /de/app → /app in German.
    const url = here(request);
    url.pathname = appLike ? pathname : localePath(urlLocale, pathname);
    // A 307 with the cookie: /en/... is how an outside link asks for English, and that choice is kept (a 308 would be
    // cached by the browser without the cookie).
    const res = NextResponse.redirect(url, 307);
    res.cookies.set(LOCALE_COOKIE, urlLocale, { path: "/", maxAge: 60 * 60 * 24 * 400, sameSite: "lax" });
    return res;
  }
  // Pages only (no files, API or route handlers), read with GET by a browser, not the app's own data requests.
  const arriving =
    !urlLocale && !appLike && isPagePath(page) && (request.method === "GET" || request.method === "HEAD") && !request.headers.has("rsc") && !request.headers.has("next-router-prefetch");
  if (arriving) {
    const referer = request.headers.get("referer");
    const fromSite = !!referer && URL.canParse(referer) && new URL(referer).host === request.headers.get("host");
    const locale = arrivalLocale({ cookie: request.cookies.get(LOCALE_COOKIE)?.value, acceptLanguage: request.headers.get("accept-language"), fromSite });
    if (locale) {
      const url = here(request);
      url.pathname = localePath(locale, pathname);
      const res = NextResponse.redirect(url, 307);
      res.headers.set("Cache-Control", "private, no-store");
      res.headers.set("Vary", "Accept-Language, Cookie, Referer");
      return res;
    }
  }
  const withHeaders = (res: NextResponse) => {
    if (s === "admin" && !pathname.startsWith("/_next/")) for (const [k, v] of Object.entries(adminHeaders())) res.headers.set(k, v);
    // The docs host's pages are the same for everyone, like the website's (next.config.ts lists those by path, which
    // can't tell this host's /local-models from the website's): a CDN may keep them 10 minutes.
    if (s === "docs" && route.action === "rewrite" && !page.includes(".")) res.headers.set("Cache-Control", DOCS_PAGE_CACHE);
    // An English address answers differently by the visitor's language (the arrival redirect above), so a cache must
    // keep it apart per language. (A CDN that ignores Vary for pages has to skip caching them or forward these headers.)
    if (arriving) res.headers.set("Vary", "Accept-Language, Cookie, Referer");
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
    const url = here(request);
    url.pathname = "/login";
    // After signing in, safeNext's default is the chat already.
    url.search = pathname === "/app" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return withHeaders(NextResponse.redirect(url));
  }
  if (isPagePath(page)) {
    // The desktop app's setting comes in a header of its own (DESKTOP_LANGUAGE_HEADER); "auto" follows the system.
    const desktopChoice = s === "desktop" ? request.headers.get(DESKTOP_LANGUAGE_HEADER) : null;
    const saved = desktopChoice ? (desktopChoice === "auto" ? undefined : desktopChoice) : request.cookies.get(LOCALE_COOKIE)?.value;
    const locale = appLike
      ? negotiateLocale({ cookie: saved, acceptLanguage: request.headers.get("accept-language") })
      : (urlLocale ?? DEFAULT_LOCALE);
    const url = here(request);
    url.pathname = page === "/" ? `/${locale}` : `/${locale}${page}`;
    return withHeaders(NextResponse.rewrite(url, forward));
  }
  if (route.action === "rewrite") {
    const url = here(request);
    url.pathname = route.to;
    return withHeaders(NextResponse.rewrite(url, forward));
  }
  return withHeaders(NextResponse.next(forward));
}

// Every path except Next's build assets: the surface rules cover pages and API routes alike.
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
