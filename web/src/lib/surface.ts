/**
 * Which part of NeuralGTR this web process serves (`NEURALGTR_SURFACE`, docs/services.md):
 *
 * - `all` (default, local development): the product and the admin console on one host, as one app.
 * - `app`: the product only (chat, account, sharing). `/admin` and `/api/admin` don't exist here.
 * - `admin`: the admin console only, on its own host (`admin.<domain>`): `/` is the console, plus
 *   sign-in and the admin API. Everything else is a 404. Admin sign-ins there are separate sessions
 *   with a short lifetime, and they must be strong: a passkey or the two-step code, never a password alone.
 *
 * A host with its own domains can run the same image twice, once per surface, so a bug or a stolen
 * session on the product side can't reach the admin console (docs/services.md).
 */

import { consoleRewrite } from "./admin-routes";

export type Surface = "all" | "app" | "admin";

export function parseSurface(raw: string | undefined): Surface {
  const v = raw?.trim().toLowerCase();
  return v === "app" || v === "admin" ? v : "all";
}

export const surface = (): Surface => parseSurface(process.env.NEURALGTR_SURFACE);

const isAdminPath = (p: string) => p === "/admin" || p.startsWith("/admin/") || p === "/api/admin" || p.startsWith("/api/admin/");

/** Sign-in routes the admin console needs (no sign-up, no password reset page). */
const ADMIN_AUTH = new Set(["/api/auth/session", "/api/auth/login", "/api/auth/login/verify", "/api/auth/passkey", "/api/auth/logout"]);

/** Files every page needs: Next's assets, icons, brand images. */
const isAsset = (p: string) =>
  p.startsWith("/_next/") ||
  p.startsWith("/brand/") ||
  /^\/(favicon\.ico|icon\.png|apple-icon\.png|opengraph-image\.png|twitter-image\.png|robots\.txt)$/.test(p);

/**
 * What a surface does with a path: `serve` it, answer `404`, or `rewrite` it to another path
 * (the admin host's `/` is the console page at `/admin`, and `/users/<id>` is `/admin/users/<id>`).
 */
export function routeFor(s: Surface, pathname: string): { action: "serve" } | { action: "404" } | { action: "rewrite"; to: string } {
  if (s === "all") return { action: "serve" };
  if (s === "app") return isAdminPath(pathname) ? { action: "404" } : { action: "serve" };
  if (pathname === "/") return { action: "rewrite", to: "/admin" };
  const section = consoleRewrite(pathname);
  if (section) return { action: "rewrite", to: section };
  if (isAdminPath(pathname) || pathname === "/login" || ADMIN_AUTH.has(pathname) || isAsset(pathname)) return { action: "serve" };
  return { action: "404" };
}

/**
 * Where the product links to the admin console: `/admin` on one host, `NEURALGTR_ADMIN_URL`
 * (e.g. https://admin.example.com) when the console runs on its own host, or null (no link).
 */
export function adminLink(s: Surface = surface()): string | null {
  if (s === "all") return "/admin";
  if (s === "admin") return "/";
  return process.env.NEURALGTR_ADMIN_URL?.trim().replace(/\/$/, "") || null;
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
