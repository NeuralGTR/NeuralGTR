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

describe("proxy: a visitor's language on the website and docs", () => {
  const site = "https://example.com";
  const german = { "accept-language": "de-DE,de;q=0.9,en;q=0.5" };

  it("sends a visitor from elsewhere to their browser's language, and keeps the path and query", () => {
    process.env.NEURALGTR_SURFACE = "app";
    const res = call(`${site}/features?ref=x`, german);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${site}/de/features?ref=x`);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(call(`${site}/`, german).headers.get("location")).toBe(`${site}/de`);
  });

  it("lets the saved choice win over the browser, English included", () => {
    process.env.NEURALGTR_SURFACE = "app";
    expect(call(`${site}/features`, { ...german, cookie: "neuralgtr-locale=ja" }).headers.get("location")).toBe(`${site}/ja/features`);
    const english = call(`${site}/features`, { ...german, cookie: "neuralgtr-locale=en" });
    expect(english.status).toBe(200);
    expect(english.headers.get("vary")).toContain("Accept-Language");
  });

  it("stays on the English page for the site's own links, crawlers, English browsers and the app", () => {
    process.env.NEURALGTR_SURFACE = "app";
    expect(call(`${site}/features`, { ...german, referer: `${site}/de/features` }).status).toBe(200);
    expect(call(`${site}/features`, { "accept-language": "" }).status).toBe(200);
    expect(call(`${site}/features`, { "accept-language": "en-GB,de;q=0.5" }).status).toBe(200);
    expect(call(`${site}/features`, { ...german, rsc: "1" }).status).toBe(200);
    expect(call(`${site}/app`, german).headers.get("x-middleware-rewrite")).toContain("/de/app");
    expect(call(`${site}/api/version`, german).status).toBe(200);
  });

  it("keeps an English link's choice: /en/... goes to the English address and saves English", () => {
    process.env.NEURALGTR_SURFACE = "app";
    const res = call(`${site}/en/features`, german);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${site}/features`);
    expect(res.headers.get("set-cookie")).toContain("neuralgtr-locale=en");
  });
});

describe("proxy: rewrites keep the server's own address", () => {
  afterEach(() => {
    delete process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE;
  });

  it("keeps 127.0.0.1 in the desktop build's rewrites (as localhost, Next would forward them out: the desktop app's Bad gateway)", () => {
    // What skipProxyUrlNormalize sets in the desktop build (next.config.ts).
    process.env.__NEXT_NO_MIDDLEWARE_URL_NORMALIZE = "1";
    process.env.NEURALGTR_SURFACE = "app";
    expect(call("http://127.0.0.1:3000/app").headers.get("x-middleware-rewrite")).toBe("http://127.0.0.1:3000/en/app");
    expect(call("http://127.0.0.1:3000/features").headers.get("x-middleware-rewrite")).toBe("http://127.0.0.1:3000/en/features");
  });

  it("leaves the hosted build's rewrites as Next normalizes them", () => {
    process.env.NEURALGTR_SURFACE = "app";
    expect(call("http://127.0.0.1:3000/features").headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/en/features");
  });
});
