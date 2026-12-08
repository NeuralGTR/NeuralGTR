import { afterEach, describe, expect, it } from "vitest";

import { isDocsHost } from "./docs/url";
import { adminHeaders, adminLink, adminNeedsMfa, appLink, desktopRequestAllowed, hostSurface, isAdminHost, parseSurface, productOnly, routeFor } from "./surface";

afterEach(() => {
  delete process.env.NEURALGTR_ADMIN_URL;
  delete process.env.NEURALGTR_APP_URL;
  delete process.env.NEURALGTR_ADMIN_MFA;
});

describe("surfaces", () => {
  it("defaults to one host with everything", () => {
    expect(parseSurface(undefined)).toBe("all");
    expect(parseSurface(" Admin ")).toBe("admin");
    expect(parseSurface("nonsense")).toBe("all");
    for (const p of ["/", "/admin", "/api/admin/users", "/account"]) expect(routeFor("all", p)).toEqual({ action: "serve" });
  });

  it("sends old Code links to /app/code on every product surface", () => {
    for (const s of ["all", "app", "desktop"] as const) {
      expect(routeFor(s, "/code")).toEqual({ action: "redirect", to: "/app/code" });
      expect(routeFor(s, "/code/x")).toEqual({ action: "redirect", to: "/app/code/x" });
      expect(routeFor(s, "/codex")).not.toEqual(expect.objectContaining({ action: "redirect" }));
    }
    expect(routeFor("admin", "/code")).toEqual({ action: "404" });
  });

  it("keeps the admin console off the product host", () => {
    for (const p of ["/admin", "/admin/x", "/api/admin", "/api/admin/users/1"]) expect(routeFor("app", p)).toEqual({ action: "404" });
    for (const p of ["/", "/app", "/app/code", "/account", "/login", "/api/chat", "/share/abc", "/administrator"]) expect(routeFor("app", p)).toEqual({ action: "serve" });
  });

  it("serves only the console, sign-in and the admin API on the admin host", () => {
    expect(routeFor("admin", "/")).toEqual({ action: "rewrite", to: "/admin" });
    for (const p of ["/admin", "/api/admin/stats", "/login", "/api/auth/login", "/api/auth/login/verify", "/api/auth/session", "/api/auth/logout", "/_next/static/x.js", "/favicon.ico", "/brand/logo.svg", "/icons/icon-192.png"]) {
      expect(routeFor("admin", p)).toEqual({ action: "serve" });
    }
    for (const p of ["/account", "/api/chat", "/api/auth/signup", "/api/auth/reset", "/api/account", "/share/abc", "/api/models", "/api/geo", "/manifest.webmanifest"]) {
      expect(routeFor("admin", p)).toEqual({ action: "404" });
    }
  });

  it("serves the product only in the desktop app", () => {
    expect(parseSurface("desktop")).toBe("desktop");
    expect(productOnly("desktop")).toBe(true);
    expect(productOnly("all")).toBe(false);
    for (const p of ["/admin", "/api/admin/users"]) expect(routeFor("desktop", p)).toEqual({ action: "404" });
    for (const p of ["/app", "/app/code", "/api/chat", "/login"]) expect(routeFor("desktop", p)).toEqual({ action: "serve" });
    // No website inside the app: its / is the chat.
    for (const p of ["/", "/compare", "/products/desktop"]) expect(routeFor("desktop", p)).toEqual({ action: "redirect", to: "/app" });
    for (const p of ["/compare", "/products/code"]) expect(routeFor("app", p)).toEqual({ action: "serve" });
    process.env.NEURALGTR_ADMIN_URL = "https://admin.example.com";
    expect(adminLink("desktop")).toBeNull();
  });

  it("answers only the desktop app's own window", () => {
    const token = "a".repeat(43);
    expect(desktopRequestAllowed("127.0.0.1:51234", token, token)).toBe(true);
    expect(desktopRequestAllowed("localhost:51234", token, token)).toBe(true);
    expect(desktopRequestAllowed("127.0.0.1:51234", "b".repeat(43), token)).toBe(false);
    expect(desktopRequestAllowed("127.0.0.1:51234", undefined, token)).toBe(false);
    expect(desktopRequestAllowed("evil.example:51234", token, token)).toBe(false);
    expect(desktopRequestAllowed("127.0.0.1:51234", token, undefined)).toBe(false);
    expect(desktopRequestAllowed("127.0.0.1:51234", "short", "short")).toBe(false);
  });

  it("links between the hosts", () => {
    expect(adminLink("all")).toBe("/admin");
    expect(adminLink("app")).toBeNull();
    process.env.NEURALGTR_ADMIN_URL = "https://admin.example.com/";
    expect(adminLink("app")).toBe("https://admin.example.com");
    expect(appLink("app")).toBe("");
    process.env.NEURALGTR_APP_URL = "https://example.com";
    expect(appLink("admin")).toBe("https://example.com");
  });

  it("requires two-step sign-in on the admin host by default", () => {
    expect(adminNeedsMfa("admin")).toBe(true);
    expect(adminNeedsMfa("all")).toBe(false);
    process.env.NEURALGTR_ADMIN_MFA = "required";
    expect(adminNeedsMfa("all")).toBe(true);
    process.env.NEURALGTR_ADMIN_MFA = "optional";
    expect(adminNeedsMfa("admin")).toBe(false);
  });

  it("gives the admin host a strict content policy", () => {
    const h = adminHeaders(false);
    expect(h["Content-Security-Policy"]).toContain("connect-src 'self'");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).not.toContain("unsafe-eval");
    expect(h["Cache-Control"]).toBe("no-store");
  });
});

describe("one process for several hosts", () => {
  it("serves the console's host as the admin surface only from a product process", () => {
    process.env.NEURALGTR_ADMIN_URL = "https://admin.example.com/";
    expect(isAdminHost("admin.example.com")).toBe(true);
    expect(isAdminHost("ADMIN.example.com")).toBe(true);
    expect(isAdminHost("example.com")).toBe(false);
    expect(isAdminHost("admin.example.com.evil.io")).toBe(false);
    expect(isAdminHost("admin.localhost:3000")).toBe(true);
    for (const base of ["app", "all"] as const) {
      expect(hostSurface(base, "admin.example.com", isDocsHost)).toBe("admin");
      expect(hostSurface(base, "example.com", isDocsHost)).toBe(base);
      expect(hostSurface(base, "docs.neuralgtr.com", isDocsHost)).toBe("docs");
    }
    // A desktop or docs process never becomes the console, whatever Host a request names.
    expect(hostSurface("desktop", "admin.example.com", isDocsHost)).toBe("desktop");
    expect(hostSurface("docs", "admin.example.com", isDocsHost)).toBe("docs");
  });

  it("matches no production host when NEURALGTR_ADMIN_URL is unset", () => {
    expect(isAdminHost("admin.neuralgtr.com")).toBe(false);
    expect(hostSurface("app", "admin.neuralgtr.com", isDocsHost)).toBe("app");
  });

  it("links the product to the console's own address once it has one", () => {
    expect(adminLink("all")).toBe("/admin");
    process.env.NEURALGTR_ADMIN_URL = "https://admin.example.com";
    expect(adminLink("all")).toBe("https://admin.example.com");
    expect(adminLink("app")).toBe("https://admin.example.com");
    process.env.NEURALGTR_ADMIN_URL = "not a url";
    expect(adminLink("app")).toBeNull();
  });
});
