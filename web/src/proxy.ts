import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic page redirects for accounts (docs/accounts.md). It only looks for the session
 * cookie; the real checks (is the session valid, is this an admin) run in every route handler.
 * - /account and /admin without a session cookie go to /login.
 * - With `NEURALGTR_ACCOUNTS=required`, so does the chat itself.
 */
export function proxy(request: NextRequest) {
  const mode = process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase();
  if (mode === "off") return NextResponse.next();
  if (request.cookies.has("ngtr_session")) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  const needsAccount = pathname.startsWith("/account") || pathname.startsWith("/admin") || (mode === "required" && pathname === "/");
  if (!needsAccount) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/", "/account/:path*", "/admin/:path*"] };
