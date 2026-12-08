import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import { proxy } from "./proxy";

afterEach(() => {
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_URL;
});

// A browser always sends Host; a signed-in one sends the session cookie, so the console isn't sent to /login first.
const call = (url: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(url, { headers: { host: new URL(url).host, cookie: "__Host-ngtr_session=x", ...headers } }));
/** The request header the proxy passes on to the route (Next sends it as `x-middleware-request-<name>`). */
const forwarded = (res: Response) => res.headers.get("x-middleware-request-x-neuralgtr-surface");

describe("proxy: the surface follows the host", () => {
  it("serves the console's host as the console from a product process, and refuses the console on the product host", () => {
    process.env.NEURALGTR_SURFACE = "app";
    process.env.NEURALGTR_ADMIN_URL = "https://admin.example.com";
    expect(call("https://example.com/admin").status).toBe(404);
    expect(call("https://example.com/api/admin/users").status).toBe(404);
    const home = call("https://admin.example.com/");
    expect(home.headers.get("x-middleware-rewrite")).toContain("/admin");
    expect(forwarded(home)).toBe("admin");
    expect(home.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(call("https://admin.example.com/app").status).toBe(404);
  });

  it("never passes on a surface the client sent", () => {
    process.env.NEURALGTR_SURFACE = "app";
    process.env.NEURALGTR_ADMIN_URL = "https://admin.example.com";
    const res = call("https://example.com/api/auth/session", { "x-neuralgtr-surface": "admin" });
    expect(forwarded(res)).toBe("app");
  });
});
