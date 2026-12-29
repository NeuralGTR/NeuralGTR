import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as activityGet } from "@/app/api/account/activity/route";
import { DELETE as sessionsDelete } from "@/app/api/account/sessions/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { LEGAL_VERSION } from "@/lib/legal";

import { breachCount } from "./breach";
import { all, count, resetDatabaseForTests, run } from "./db";
import { HOST_PREFIX, cookie, gate, readCookie, resetRateLimitsForTests, sessionCookie, userHandler } from "./http";
import { deletePasskey } from "./passkeys";
import {
  SESSION_DAYS,
  SESSION_MAX_DAYS,
  adminUpdateUser,
  beginTotpSetup,
  changeEmail,
  checkNewPassword,
  createUser,
  disableTotp,
  enableTotp,
  rotateSession,
  securityActivity,
  signIn,
  userForSession,
} from "./store";
import { hotp, stepAt } from "./totp";

const client = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36" };
const phone = { ip: "10.1.1.1", userAgent: "Mozilla/5.0 (Linux; Android 14) Firefox/131.0" };
const PW = "correct horse battery";
const DAY = 86_400_000;

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
});
afterEach(() => {
  process.env.NEURALGTR_BREACH_CHECK = "off";
  vi.unstubAllGlobals();
});

async function session(email: string, c = client) {
  const s = await signIn(email, PW, c);
  if (s.kind !== "session") throw new Error("expected a session");
  return { token: s.token, id: (await userForSession(s.token))!.sessionId };
}

const req = (path: string, token: string | null, init: RequestInit & { https?: boolean } = {}) =>
  new Request(`${init.https ? "https" : "http"}://localhost${path}`, {
    ...init,
    headers: {
      ...(token ? { cookie: `${init.https ? HOST_PREFIX : ""}ngtr_session=${token}` } : {}),
      "content-type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
  });

const setCookies = (r: Response) => r.headers.getSetCookie();

describe("session lifetime", () => {
  it("slides with use, but ends 90 days after sign-in however active it is", async () => {
    await createUser({ email: "a@x.io", password: PW }, client);
    const s = await session("a@x.io");
    // Used every day: the idle expiry keeps moving, the absolute one doesn't.
    await run("UPDATE sessions SET created_at = ?, last_seen_at = ? WHERE id = ?", Date.now() - (SESSION_MAX_DAYS - 1) * DAY, Date.now() - 10 * 60_000, s.id);
    expect(await userForSession(s.token)).not.toBeNull();
    await run("UPDATE sessions SET created_at = ? WHERE id = ?", Date.now() - (SESSION_MAX_DAYS + 1) * DAY, s.id);
    expect(await userForSession(s.token)).toBeNull();
    expect(SESSION_DAYS).toBeLessThan(SESSION_MAX_DAYS);
  });

  it("rotates a session's token, keeping when it signed in", async () => {
    await createUser({ email: "a@x.io", password: PW }, client);
    const s = await session("a@x.io");
    const next = (await rotateSession(s.id))!;
    expect(await userForSession(s.token)).toBeNull();
    const now = await userForSession(next);
    expect(now?.user.email).toBe("a@x.io");
    expect(now?.method).toBe("password");
  });
});

describe("security changes sign out other devices and rotate this one", () => {
  it("two-step on and off", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const mine = await session("a@x.io");
    const other = await session("a@x.io", phone);
    const { secret } = await beginTotpSetup(u.id, PW);
    const { token } = await enableTotp(u.id, hotp(secret, stepAt(Date.now())), client, mine.id);
    expect(await userForSession(other.token)).toBeNull();
    expect(await userForSession(mine.token)).toBeNull();
    const current = (await userForSession(token!))!;
    expect(current.user.id).toBe(u.id);

    // A device that signed in again in between is signed out when it is turned off.
    await run("INSERT INTO sessions (id, user_id, kind, surface, created_at, last_seen_at, expires_at) VALUES ('x', ?, 'session', 'app', ?, ?, ?)", u.id, Date.now(), Date.now(), Date.now() + DAY);
    const after = await disableTotp(u.id, PW, client, current.sessionId);
    expect(await userForSession(after!)).not.toBeNull();
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE id = 'x'")).toBe(0);
  });

  it("an email change", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const mine = await session("a@x.io");
    const other = await session("a@x.io", phone);
    const { user, token } = await changeEmail(u.id, "b@x.io", PW, client, mine.id);
    expect(user.email).toBe("b@x.io");
    expect(await userForSession(other.token)).toBeNull();
    expect(await userForSession(token!)).not.toBeNull();
  });

  it("removing a passkey", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const mine = await session("a@x.io");
    const other = await session("a@x.io", phone);
    await run("INSERT INTO passkeys (id, user_id, public_key, rp_id, created_at) VALUES ('pk1', ?, 'x', 'localhost', ?)", u.id, Date.now());
    const { removed, token } = await deletePasskey(u.id, "pk1", client, mine.id);
    expect(removed).toBe(true);
    expect(await userForSession(other.token)).toBeNull();
    expect(await userForSession(token!)).not.toBeNull();
    expect((await deletePasskey(u.id, "pk1", client, mine.id)).removed).toBe(false);
  });
});

describe("sign-in", () => {
  it("pauses password sign-in for an account after 20 wrong passwords, across IPs", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    for (let i = 0; i < 20; i++) {
      await run("INSERT INTO audit (at, target_id, action, ip) VALUES (?, ?, 'auth.login_failed', ?)", Date.now(), u.id, `10.0.0.${i}`);
    }
    await expect(signIn("a@x.io", PW, phone)).rejects.toMatchObject({ status: 429 });
  });

  it("ends the session this browser had when it signs in again (no session fixation)", async () => {
    await createUser({ email: "a@x.io", password: PW }, client);
    const before = await session("a@x.io");
    const res = await loginPost(req("/api/auth/login", before.token, { method: "POST", body: JSON.stringify({ email: "a@x.io", password: PW }) }));
    expect(res.status).toBe(200);
    expect(await userForSession(before.token)).toBeNull();
    const line = setCookies(res).find((c) => c.startsWith("ngtr_session=") && !c.includes("Max-Age=0"))!;
    expect(await userForSession(decodeURIComponent(line.split(";")[0].split("=")[1]))).not.toBeNull();
  });

  it("notes a sign-in from a new kind of device, but not the first one or a known one", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    await session("a@x.io");
    await session("a@x.io");
    await session("a@x.io", phone);
    await session("a@x.io", phone);
    const logins = (await securityActivity(u.id)).filter((e) => e.action === "auth.login").reverse();
    expect(logins.map((e) => !!e.newDevice)).toEqual([false, false, true, false]);
    expect(logins[2].device).toBe("Firefox on Android");
  });

  it("refuses cross-site writes even without an Origin header", async () => {
    const route = userHandler(() => new Response("ok"));
    const r = await route(new Request("http://localhost/api/account", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }));
    expect(r.status).toBe(403);
  });

  it("lets the extension chat signed out from its own origin, but not with a session cookie or from a web page", async () => {
    await createUser({ email: "g@x.io", password: PW }, client);
    const { token } = await session("g@x.io");
    const headers = { origin: "chrome-extension://abc", "sec-fetch-site": "cross-site" };
    const guest = await gate(req("/api/chat", null, { method: "POST", headers }));
    expect(guest).not.toBeInstanceOf(Response);
    const withCookie = await gate(req("/api/chat", token, { method: "POST", headers }));
    expect(withCookie).toBeInstanceOf(Response);
    expect((withCookie as Response).status).toBe(403);
    // A web page without cookies is still refused: it could spend a visitor's guest allowance.
    const page = await gate(req("/api/chat", null, { method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }));
    expect((page as Response).status).toBe(403);
  });
});

describe("cookies", () => {
  it("uses the __Host- prefix and Secure on HTTPS, a plain name on http", () => {
    const https = new Request("https://example.com/");
    expect(cookie(https, "ngtr_mfa", "t", 60)).toMatch(/^__Host-ngtr_mfa=t; Path=\/; HttpOnly; SameSite=Lax; Max-Age=60; Secure$/);
    expect(cookie(new Request("http://localhost/"), "ngtr_mfa", "t", 60)).toMatch(/^ngtr_mfa=t; .*Max-Age=60$/);
    // The cookie lasts as long as a session can; the server decides earlier endings.
    expect(sessionCookie(https, "t")).toContain(`Max-Age=${SESSION_MAX_DAYS * 86_400}`);
    // The prefixed cookie wins over an old plain one.
    const both = new Request("https://example.com/", { headers: { cookie: "ngtr_session=old; __Host-ngtr_session=new" } });
    expect(readCookie(both, "ngtr_session")).toBe("new");
  });

  it("signs out every session cookie this browser sent, and everywhere on request", async () => {
    await createUser({ email: "a@x.io", password: PW }, client);
    const legacy = await session("a@x.io");
    const current = await session("a@x.io");
    const res = await logoutPost(
      new Request("https://localhost/api/auth/logout", {
        method: "POST",
        headers: { cookie: `ngtr_session=${legacy.token}; __Host-ngtr_session=${current.token}` },
      }),
    );
    expect(await userForSession(legacy.token)).toBeNull();
    expect(await userForSession(current.token)).toBeNull();
    expect(setCookies(res).every((c) => c.includes("Max-Age=0"))).toBe(true);
    expect(setCookies(res).map((c) => c.split("=")[0]).sort()).toEqual(["__Host-ngtr_session", "ngtr_session"]);

    const a = await session("a@x.io");
    const b = await session("a@x.io", phone);
    const r = await sessionsDelete(req("/api/account/sessions?everywhere=1", a.token, { method: "DELETE" }));
    expect(((await r.json()) as { count: number }).count).toBe(2);
    expect(await userForSession(a.token)).toBeNull();
    expect(await userForSession(b.token)).toBeNull();
  });
});

describe("security activity", () => {
  it("shows the account's own events, staff changes without who made them", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    await expect(signIn("a@x.io", "wrong password!!", phone)).rejects.toThrow();
    const s = await session("a@x.io");
    await adminUpdateUser(u.id, { dailyLimit: 5 }, admin.id, client);
    const res = await activityGet(req("/api/account/activity", s.token));
    const { events } = (await res.json()) as { events: { action: string; byStaff: boolean; ip: string }[] };
    expect(events.map((e) => e.action)).toEqual(["admin.user_update", "auth.login", "auth.login_failed", "account.signup"]);
    expect(events[0].byStaff).toBe(true);
    expect(events[2].ip).toBe("10.1.1.1");
    expect(JSON.stringify(events)).not.toContain("admin@x.io");
  });
});

describe("breached passwords", () => {
  const fake = (body: string, ok = true) => vi.fn(async () => new Response(body, { status: ok ? 200 : 503 }));
  const sha1 = async (p: string) =>
    Buffer.from(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(p))).toString("hex").toUpperCase();

  it("sends only the first 5 hash characters, padded, and matches the rest here", async () => {
    process.env.NEURALGTR_BREACH_CHECK = "on";
    const h = await sha1(PW);
    const f = fake(`AAAA:3\r\n${h.slice(5)}:42\r\nBBBB:0`);
    expect(await breachCount(PW, f)).toBe(42);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`);
    expect((init.headers as Record<string, string>)["Add-Padding"]).toBe("true");
    expect(await breachCount("a different password", fake("AAAA:3"))).toBe(0);
    // Down or off: no answer, so the password is not refused for it.
    expect(await breachCount(PW, fake("", false))).toBeNull();
    process.env.NEURALGTR_BREACH_CHECK = "off";
    expect(await breachCount(PW, f)).toBeNull();
  });

  it("refuses a breached password when setting one", async () => {
    process.env.NEURALGTR_BREACH_CHECK = "on";
    const h = await sha1(PW);
    vi.stubGlobal("fetch", fake(`${h.slice(5)}:7`));
    await expect(checkNewPassword(PW, "a@x.io")).rejects.toThrow(/breach/);
    await expect(createUser({ email: "a@x.io", password: PW }, client)).rejects.toThrow(/breach/);
    await expect(checkNewPassword("another long passphrase", "a@x.io")).resolves.toBeUndefined();
  });
});

describe("sign-up needs the 18+ and terms box ticked", () => {
  const signup = (b: Record<string, unknown>) => signupPost(req("/api/auth/signup", null, { method: "POST", body: JSON.stringify({ email: "new@x.io", name: "Ada", password: PW, ...b }) }));

  it("refuses a sign-up that didn't agree, even sent straight to the route", async () => {
    for (const acceptTerms of [undefined, false, "true", 1]) {
      const res = await signup({ acceptTerms });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/18 or older.*Terms of Service/);
    }
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(0);
  });

  it("refuses a sign-up without a name, since account emails greet the person by it", async () => {
    for (const name of [undefined, "", "   ", 7]) {
      const res = await signup({ name, acceptTerms: true });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Enter your name.");
    }
    expect(await count("SELECT COUNT(*) AS n FROM users")).toBe(0);
  });

  it("keeps the version agreed to and when, with the account", async () => {
    const res = await signup({ acceptTerms: true });
    expect(res.status).toBe(200);
    const [row] = await all<{ terms_version: string; terms_accepted_at: number }>("SELECT terms_version, terms_accepted_at FROM users");
    expect(row.terms_version).toBe(LEGAL_VERSION);
    expect(Number(row.terms_accepted_at)).toBeGreaterThan(0);
  });

  it("records nothing for an account staff added", async () => {
    await createUser({ email: "staff-made@x.io", password: PW }, client, "usr_admin");
    const [row] = await all<{ terms_version: string | null }>("SELECT terms_version FROM users");
    expect(row.terms_version).toBeNull();
  });
});
