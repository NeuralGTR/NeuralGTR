/**
 * Which part of NeuralGTR this web process serves (`NEURALGTR_SURFACE`, docs/operations/services.md):
 *
 * - `all` (default, local development): the product and the admin console on one host, as one app.
 * - `app`: the product only (chat, account, sharing). `/admin` and `/api/admin` don't exist here.
 * - `admin`: the admin console only, on its own host (`admin.<domain>`): `/` is the console, plus
 *   sign-in and the admin API. Everything else is a 404. Admin sign-ins there are separate sessions
 *   with a short lifetime, and they must be strong: a passkey or the two-step code, never a password alone.
 * - `docs`: the public documentation site only (`docs.<domain>`, docs/product/docs-site.md): `/<slug>` is the page at
 *   `/docs/<slug>`, plus the docs' own robots.txt, sitemap.xml and llms.txt. Everything else is a 404. The product host
 *   also serves the docs this way when a request names the docs host (`isDocsHost`), so one process can serve both.
 * - `desktop`: the server inside the NeuralGTR Desktop app (docs/product/desktop.md). The product only, like
 *   `app`, and it answers only the app's own window: a per-launch secret header and a loopback host
 *   (`desktopRequestAllowed`), so other programs and web pages on the machine can't use it.
 *
 * A host with its own domains can run the same image twice, once per surface, so a bug or a stolen
 * session on the product side can't reach the admin console (docs/operations/services.md).
 */

import { consoleRewrite } from "./admin-routes";
import { DOCS_FILES, docsUrl, isDocsSlugPath } from "./docs/url";
import { isSitePage } from "./site-pages";

export type Surface = "all" | "app" | "admin" | "docs" | "desktop";

export function parseSurface(raw: string | undefined): Surface {
  const v = raw?.trim().toLowerCase();
  return v === "app" || v === "admin" || v === "docs" || v === "desktop" ? v : "all";
}

export const surface = (): Surface => parseSurface(process.env.NEURALGTR_SURFACE);

/**
 * The header the proxy sets on every request it passes on: the surface that request is served as. The proxy drops any
 * copy a client sent first, so route handlers and pages can trust it (`requestSurface()` in lib/server/request-surface.ts).
 */
export const SURFACE_HEADER = "x-neuralgtr-surface";

/** The admin console's own address (`NEURALGTR_ADMIN_URL`, e.g. https://admin.example.com), or null. No trailing slash. */
export function adminUrl(raw = process.env.NEURALGTR_ADMIN_URL): string | null {
  const v = raw?.trim().replace(/\/+$/, "");
  return v && /^https?:\/\/[^/\s]+$/.test(v) ? v : null;
}

/**
 * Whether a request's Host header names the admin console's host: the host of `NEURALGTR_ADMIN_URL`, or
 * `admin.localhost` on any port (local development; browsers resolve *.localhost to this computer).
 */
export function isAdminHost(host: string | null | undefined, base = adminUrl()): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return (base !== null && h === new URL(base).host) || /^admin\.localhost(:\d{1,5})?$/.test(h);
}

/**
 * The surface one request is served as. A product process (`app`, or `all` in development) also answers for the docs
 * host and the admin console's host, as those surfaces, so one process can serve all three addresses with each kept
 * to its own routes and sessions (docs/operations/services.md#one-process-several-hosts). Other surfaces are fixed.
 */
export function hostSurface(base: Surface, host: string | null | undefined, docs: (h: string | null | undefined) => boolean): Surface {
  if (base !== "app" && base !== "all") return base;
  if (isAdminHost(host)) return "admin";
  if (docs(host)) return "docs";
  return base;
}

/** Surfaces without the admin console: the product's, and the docs site's. The console and its API don't exist there. */
export const productOnly = (s: Surface = surface()): boolean => s === "app" || s === "desktop" || s === "docs";

/** The header the desktop app's main process adds to every request from its window (desktop/src/main.ts). */
export const DESKTOP_HEADER = "x-neuralgtr-desktop";

/**
 * The desktop app's Language setting ("es", or "auto"), which its main process adds to every request from the window
 * (desktop/src/app-locale.ts): the window's pages keep no cookies, and the main process's own cookie store would put
 * an old `LOCALE_COOKIE` in place of one it set. Read only on the desktop surface, after the secret is checked.
 */
export const DESKTOP_LANGUAGE_HEADER = "x-neuralgtr-language";

/**
 * Whether a request reached the desktop server from the app's own window: the host is loopback (no DNS
 * rebinding through another name) and the header holds this launch's secret (`NEURALGTR_DESKTOP_TOKEN`).
 * Only the app's main process knows the secret: it serves the window from `neuralgtr://app` and adds
 * the header when it forwards each request, so the page itself never sees it.
 */
export function desktopRequestAllowed(host: string | null, secret: string | null | undefined, token = process.env.NEURALGTR_DESKTOP_TOKEN): boolean {
  if (!token || token.length < 32 || !secret || !host) return false;
  if (!/^(127\.0\.0\.1|localhost):\d{1,5}$/.test(host)) return false;
  if (secret.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}

const isAdminPath = (p: string) => p === "/admin" || p.startsWith("/admin/") || p === "/api/admin" || p.startsWith("/api/admin/");

/** Sign-in routes the admin console needs (no sign-up, no password reset page). */
const ADMIN_AUTH = new Set(["/api/auth/session", "/api/auth/login", "/api/auth/login/verify", "/api/auth/passkey", "/api/auth/logout"]);

/** Files every page needs: Next's assets, icons, brand images. (The product's manifest.webmanifest is not one: the admin console isn't installable.) */
export const isAsset = (p: string) =>
  p.startsWith("/_next/") ||
  p.startsWith("/brand/") ||
  p.startsWith("/icons/") ||
  /^\/(favicon\.ico|icon\.png|apple-icon\.png|opengraph-image\.png|twitter-image\.png|robots\.txt)$/.test(p);

/**
 * What a surface does with a path: `serve` it, answer `404`, `rewrite` it to another path (the admin host's `/`
 * is the console page at `/admin`, and `/users/<id>` is `/admin/users/<id>`), or `redirect` the browser.
 *
 * The product's `/` is the website about NeuralGTR and the chat is at `/app` (Code at `/app/code`;
 * docs/product/web.md#addresses). Old `/code` links still land on Code, and the desktop app has no website:
 * its `/` and the site's pages go to the chat.
 */
export type Route = { action: "serve" } | { action: "404" } | { action: "rewrite"; to: string } | { action: "redirect"; to: string };

export function routeFor(s: Surface, pathname: string): Route {
  if (s === "docs") return docsRoute(pathname);
  const isDocs = pathname === "/docs" || pathname.startsWith("/docs/");
  if (isDocs && s === "app") return { action: "redirect", to: `${docsUrl()}${pathname.slice("/docs".length) || "/"}` };
  if (isDocs && s === "desktop") return { action: "redirect", to: "/app" };
  if (s !== "admin") {
    if (pathname === "/code" || pathname.startsWith("/code/")) return { action: "redirect", to: `/app${pathname}` };
    if (s === "desktop" && isSitePage(pathname)) return { action: "redirect", to: "/app" };
  }
  if (s === "all") return { action: "serve" };
  if (productOnly(s)) return isAdminPath(pathname) ? { action: "404" } : { action: "serve" };
  if (pathname === "/") return { action: "rewrite", to: "/admin" };
  const section = consoleRewrite(pathname);
  if (section) return { action: "rewrite", to: section };
  if (isAdminPath(pathname) || pathname === "/login" || ADMIN_AUTH.has(pathname) || isAsset(pathname)) return { action: "serve" };
  return { action: "404" };
}

/**
 * The docs host (docs/product/docs-site.md#serving): its paths have no `/docs` prefix. `/` is the docs home, `/<slug>`
 * a page, and robots.txt, sitemap.xml and llms.txt are the docs' own. `/docs/...` links redirect to the short address,
 * so each page has one URL. The app, the admin console and every API are a 404 here.
 */
export function docsRoute(pathname: string): Route {
  if (pathname === "/docs" || pathname.startsWith("/docs/")) return { action: "redirect", to: pathname.slice("/docs".length) || "/" };
  if (pathname === "/") return { action: "rewrite", to: "/docs" };
  if (DOCS_FILES.has(pathname)) return { action: "rewrite", to: `/docs${pathname}` };
  // The docs pages' analytics beacon and the switch that turns it off (docs/product/analytics.md).
  if (isAsset(pathname) || pathname === "/api/analytics" || pathname === "/api/analytics/choice") return { action: "serve" };
  if (isDocsSlugPath(pathname)) return { action: "rewrite", to: `/docs${pathname}` };
  return { action: "404" };
}

/**
 * Where the product links to the admin console: `/admin` on one host, `NEURALGTR_ADMIN_URL`
 * (e.g. https://admin.example.com) when the console runs on its own host, or null (no link).
 */
export function adminLink(s: Surface = surface()): string | null {
  if (s === "admin") return "/";
  if (s === "desktop") return null;
  return adminUrl() ?? (s === "all" ? "/admin" : null);
}

/** The product's address as seen from the admin console (`NEURALGTR_APP_URL`); "" on one host. */
export function appLink(s: Surface = surface()): string {
  return s === "admin" ? process.env.NEURALGTR_APP_URL?.trim().replace(/\/$/, "") || "" : "";
}

/**
 * Two-step sign-in for admin calls: required on the admin host unless `NEURALGTR_ADMIN_MFA=optional`,
 * optional on one host (local development) unless `NEURALGTR_ADMIN_MFA=required`.
 */
export function adminNeedsMfa(s: Surface = surface()): boolean {
  const v = process.env.NEURALGTR_ADMIN_MFA?.trim().toLowerCase();
  if (v === "required") return true;
  if (v === "optional") return false;
  return s === "admin";
}

/**
 * Extra response headers for the admin host: never cached, never indexed, and a strict content
 * policy (only our own scripts, and the browser may talk to this host only).
 */
export function adminHeaders(dev = process.env.NODE_ENV !== "production"): Record<string, string> {
  const csp = [
    "default-src 'self'",
    // Next inlines its bootstrap and the theme script; dev mode also needs eval for fast refresh.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
  };
}
