import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as forgot } from "@/app/api/auth/forgot/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { GET as session } from "@/app/api/auth/session/route";

import { get, resetDatabaseForTests } from "./db";
import { resetRateLimitsForTests } from "./http";

const PW = "correct horse battery";

const post = (route: (r: Request) => Promise<Response>, path: string, body: unknown) =>
  route(new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.7" }, body: JSON.stringify(body) }));

const signUp = (botCheck?: string) => post(signup, "/api/auth/signup", { email: "sam@example.com", name: "Sam", password: PW, acceptTerms: true, botCheck });

/** Cloudflare's siteverify as the server sees it: what it was asked, answered with `success` (or a thrown error). */
function cloudflare(answer: boolean | "down") {
  const asked: URLSearchParams[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    asked.push(init.body as URLSearchParams);
    if (answer === "down") throw new TypeError("fetch failed");
    return Response.json({ success: answer, "error-codes": answer ? [] : ["invalid-input-response"] });
  });
  vi.stubGlobal("fetch", fetch);
  return { asked, fetch };
}

const accounts = async () => Number((await get<{ n: number }>("SELECT COUNT(*) AS n FROM users"))?.n);

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bot check", () => {
  it("is off without both keys: sign-up works with no token and Cloudflare is never asked", async () => {
    vi.stubEnv("NEURALGTR_TURNSTILE_SITE_KEY", "site-key");
    const { fetch } = cloudflare(true);
    expect((await signUp()).status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
    expect(((await (await session(new Request("http://localhost/api/auth/session"))).json()) as { botCheck: unknown }).botCheck).toBeNull();
  });

  describe("when on", () => {
    beforeEach(() => {
      vi.stubEnv("NEURALGTR_TURNSTILE_SITE_KEY", "site-key");
      vi.stubEnv("NEURALGTR_TURNSTILE_SECRET_KEY", "secret-key");
    });

    it("tells the page the site key, never the secret", async () => {
      const res = await session(new Request("http://localhost/api/auth/session"));
      const text = await res.text();
      expect(JSON.parse(text).botCheck).toBe("site-key");
      expect(text).not.toContain("secret-key");
    });

    it("makes an account only with a token Cloudflare accepts for this visitor", async () => {
      const { asked } = cloudflare(true);
      expect((await signUp()).status).toBe(400);
      expect(await accounts()).toBe(0);
      expect((await signUp("tok")).status).toBe(200);
      expect(Object.fromEntries(asked[0])).toEqual({ secret: "secret-key", response: "tok", remoteip: "10.0.0.7" });
      expect(await accounts()).toBe(1);
    });

    it("refuses a token Cloudflare rejects, and fails closed when Cloudflare can't be reached", async () => {
      cloudflare(false);
      expect((await signUp("bad")).status).toBe(403);
      cloudflare("down");
      expect((await signUp("tok")).status).toBe(503);
      expect(await accounts()).toBe(0);
    });

    it("guards Forgot password too", async () => {
      vi.stubEnv("NEURALGTR_MAIL", "log");
      cloudflare(false);
      expect((await post(forgot, "/api/auth/forgot", { email: "sam@example.com" })).status).toBe(400);
      expect((await post(forgot, "/api/auth/forgot", { email: "sam@example.com", botCheck: "bad" })).status).toBe(403);
    });
  });
});
