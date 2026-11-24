import { afterEach, describe, expect, it } from "vitest";

import { adminHeaders, adminLink, adminNeedsMfa, appLink, parseSurface, routeFor } from "./surface";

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

  it("keeps the admin console off the product host", () => {
    for (const p of ["/admin", "/admin/x", "/api/admin", "/api/admin/users/1"]) expect(routeFor("app", p)).toEqual({ action: "404" });
    for (const p of ["/", "/account", "/login", "/api/chat", "/share/abc", "/administrator"]) expect(routeFor("app", p)).toEqual({ action: "serve" });
  });

  it("serves only the console, sign-in and the admin API on the admin host", () => {
    expect(routeFor("admin", "/")).toEqual({ action: "rewrite", to: "/admin" });
    for (const p of ["/admin", "/api/admin/stats", "/login", "/api/auth/login", "/api/auth/login/verify", "/api/auth/session", "/api/auth/logout", "/_next/static/x.js", "/favicon.ico", "/brand/logo.svg"]) {
      expect(routeFor("admin", p)).toEqual({ action: "serve" });
    }
    for (const p of ["/account", "/api/chat", "/api/auth/signup", "/api/auth/reset", "/api/account", "/share/abc", "/api/models", "/api/geo"]) {
      expect(routeFor("admin", p)).toEqual({ action: "404" });
    }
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
