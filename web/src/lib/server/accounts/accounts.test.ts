import { beforeEach, describe, expect, it, vi } from "vitest";

import { meterStream } from "@/lib/usage-meter";
import { normalizeEmail, passwordProblem } from "@/lib/accounts/validate";

import { adminStats, listUsers } from "./admin";
import { hashPassword, verifyPassword } from "./crypto";
import { PGlite } from "@electric-sql/pglite";

import { resetDatabaseForTests, toPositional } from "./db";
import { MIGRATIONS, migrate } from "./schema";
import { accountSubject, allowanceStatus, guestSubject, recordSpend, SITE } from "./allowance";
import { all as dbAll } from "./db";
import { MODEL_ROUTE_PER_MINUTE, STEP_PER_MINUTE, gate, json, resetRateLimitsForTests, type Gate } from "./http";
import {
  ADMIN_IDLE_MS,
  ADMIN_MAX_MS,
  AccountError,
  adminDeleteUser,
  adminUpdateUser,
  beginTotpSetup,
  changePassword,
  completeMfa,
  createInvite,
  createResetToken,
  createUser,
  enableTotp,
  listSessions,
  recordRequest,
  recordTokens,
  requestsToday,
  resetPassword,
  signIn,
  updateSettings,
  usageSummary,
  userForSession,
} from "./store";
import { base32Decode, base32Encode, hotp, openTotpSecret, sealPlainTotpSecrets, stepAt, verifyTotp } from "./totp";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ADMIN_EMAILS;
  delete process.env.NEURALGTR_ACCOUNTS;
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
});

describe("validation", () => {
  it("normalizes emails and rejects junk", async () => {
    expect(normalizeEmail("  Sam@Example.COM ")).toBe("sam@example.com");
    expect(normalizeEmail("not-an-email")).toBeNull();
  });
  it("asks for long passwords, not composition rules", async () => {
    expect(passwordProblem("short")).toMatch(/at least/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/repeated/);
    expect(passwordProblem("1234567890")).toMatch(/common/);
    expect(passwordProblem(PW)).toBeNull();
  });
});

describe("crypto", () => {
  it("hashes and verifies passwords with scrypt", async () => {
    const h = await hashPassword(PW);
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(PW, h)).toBe(true);
    expect(await verifyPassword("wrong password!", h)).toBe(false);
  });
  it("matches the RFC 6238 TOTP test vector", async () => {
    // RFC 6238 appendix B, SHA1 key "12345678901234567890" at T=59s -> 94287082 (last 6 digits).
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(base32Decode(secret).toString()).toBe("12345678901234567890");
    expect(hotp(secret, stepAt(59_000))).toBe("287082");
    expect(verifyTotp(secret, "287082", 59_000)).toBe(1);
    expect(verifyTotp(secret, "000000", 59_000)).toBeNull();
  });
});

describe("accounts", () => {
  it("makes the first account an admin when no admin emails are set", async () => {
    const a = await createUser({ email: "a@x.io", password: PW }, client);
    const b = await createUser({ email: "b@x.io", password: PW }, client);
    expect(a.role).toBe("admin");
    expect(b.role).toBe("user");
  });

  it("uses NEURALGTR_ADMIN_EMAILS instead of first-come when set", async () => {
    process.env.NEURALGTR_ADMIN_EMAILS = "boss@x.io";
    expect((await createUser({ email: "first@x.io", password: PW }, client)).role).toBe("user");
    expect((await createUser({ email: "Boss@x.io", password: PW }, client)).role).toBe("admin");
  });

  it("rejects duplicate emails and honours sign-up modes", async () => {
    await createUser({ email: "a@x.io", password: PW }, client);
    await expect(createUser({ email: "A@x.io", password: PW }, client)).rejects.toThrow(/already exists/);
    await updateSettings({ signup: "closed" });
    await expect(createUser({ email: "c@x.io", password: PW }, client)).rejects.toThrow(/closed/);
    await updateSettings({ signup: "invite" });
    await expect(createUser({ email: "c@x.io", password: PW }, client)).rejects.toThrow(/invite/);
    const admin = (await signIn("a@x.io", PW, client)) as { user: { id: string } };
    const inv = await createInvite(admin.user.id, { maxUses: 1 }, client);
    await createUser({ email: "c@x.io", password: PW, invite: inv.code.toLowerCase() }, client);
    await expect(createUser({ email: "d@x.io", password: PW, invite: inv.code }, client)).rejects.toThrow(/invite/);
  });

  it("signs in, slides the session, and signs out on password change", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    await expect(signIn("a@x.io", "wrong password!!", client)).rejects.toThrow(/Wrong email or password/);
    await expect(signIn("nobody@x.io", PW, client)).rejects.toThrow(/Wrong email or password/);
    const one = await signIn("a@x.io", PW, client);
    const two = await signIn("a@x.io", PW, client);
    if (one.kind !== "session" || two.kind !== "session") throw new Error("expected sessions");
    const s1 = (await userForSession(one.token))!;
    expect(s1.user.id).toBe(u.id);
    expect(await listSessions(u.id)).toHaveLength(2);
    const rotated = await changePassword(u.id, PW, "a brand new password", client, s1.sessionId);
    // This device keeps its session under a new token; the old token and every other device are out.
    expect((await userForSession(rotated))?.user.id).toBe(u.id);
    expect(await userForSession(one.token)).toBeNull();
    expect(await userForSession(two.token)).toBeNull();
  });

  it("requires a TOTP or recovery code once two-step verification is on", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const { secret } = await beginTotpSetup(u.id, PW);
    // Enable with the previous step's code, so the current one is still unused for sign-in.
    const { codes } = await enableTotp(u.id, hotp(secret, stepAt(Date.now()) - 1), client);
    expect(codes).toHaveLength(10);
    // The database holds the secret encrypted, never as the base32 an authenticator app takes.
    const [stored] = await dbAll<{ totp_secret: string }>("SELECT totp_secret FROM users WHERE id = ?", u.id);
    expect(stored.totp_secret).not.toContain(secret);
    expect(openTotpSecret(u.id, stored.totp_secret)).toBe(secret);
    expect(() => openTotpSecret("someone-else", stored.totp_secret)).toThrow();
    const first = await signIn("a@x.io", PW, client);
    expect(first.kind).toBe("mfa");
    await expect(completeMfa(first.token, "000000", client)).rejects.toThrow(AccountError);
    // Kept, not recomputed: a 30-second step can end between the two sign-ins, and the next step's code is a new one.
    const used = hotp(secret, stepAt(Date.now()));
    const ok = await completeMfa(first.token, used, client);
    expect((await userForSession(ok.token))?.user.id).toBe(u.id);
    // The same code can't be replayed; a recovery code works once.
    const second = await signIn("a@x.io", PW, client);
    await expect(completeMfa(second.token, used, client)).rejects.toThrow(/not right/);
    expect((await completeMfa(second.token, codes[0].toUpperCase(), client)).user.id).toBe(u.id);
    const third = await signIn("a@x.io", PW, client);
    await expect(completeMfa(third.token, codes[0], client)).rejects.toThrow(/not right/);
  });

  it("needs the password to start two-step setup", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    await expect(beginTotpSetup(u.id, "not my password")).rejects.toThrow(/password is not right/);
  });

  it("caps wrong two-step codes per account, across restarted sign-ins", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const { secret } = await beginTotpSetup(u.id, PW);
    await enableTotp(u.id, hotp(secret, stepAt(Date.now()) - 1), client);
    for (let i = 0; i < 10; i++) {
      const c = await signIn("a@x.io", PW, { ...client, ip: `10.0.0.${i}` });
      await expect(completeMfa(c.token, "000000", client)).rejects.toThrow(/not right/);
    }
    const last = await signIn("a@x.io", PW, client);
    // Even the right code waits now.
    await expect(completeMfa(last.token, hotp(secret, stepAt(Date.now())), client)).rejects.toThrow(/Too many wrong codes/);
  });

  it("resets a password with a one-time admin link", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io" }, client, admin.id);
    const { token } = await createResetToken(u.id, admin.id, client);
    await resetPassword(token, "my own new password", client);
    expect((await signIn("u@x.io", "my own new password", client)).kind).toBe("session");
    await expect(resetPassword(token, "again new password", client)).rejects.toThrow(/expired or was already used/);
  });

  it("suspends (signing out), and never removes the last admin", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io", password: PW }, client);
    const s = await signIn("u@x.io", PW, client);
    await adminUpdateUser(u.id, { status: "suspended", reason: "spam" }, admin.id, client);
    expect(await userForSession(s.token)).toBeNull();
    await expect(signIn("u@x.io", PW, client)).rejects.toThrow(/suspended: spam/);
    await expect(adminUpdateUser(admin.id, { role: "user" }, admin.id, client)).rejects.toThrow(/only active admin/);
    await expect(adminDeleteUser(admin.id, admin.id, client)).rejects.toThrow(/only active admin/);
    await adminUpdateUser(u.id, { status: "active", role: "admin", staffRole: "admin" }, admin.id, client);
    await adminUpdateUser(admin.id, { role: "user" }, u.id, client);
    expect((await listUsers({ role: "admin" })).items.map((x) => x.email)).toEqual(["u@x.io"]);
  });
});

describe("database", () => {
  it("migrates once, and again is a no-op", async () => {
    const pg = await PGlite.create();
    try {
      await pg.transaction((tx) => migrate({ query: (t, p) => tx.query(t, p), exec: async (q) => void (await tx.exec(q)) }));
      await pg.transaction((tx) => migrate({ query: (t, p) => tx.query(t, p), exec: async (q) => void (await tx.exec(q)) }));
      const { rows } = await pg.query<{ version: number }>("SELECT version FROM schema_version");
      expect(rows).toEqual([{ version: MIGRATIONS.length }]);
    } finally {
      await pg.close();
    }
  });

  it("encrypts two-step secrets stored in plain text before, and leaves encrypted ones alone", async () => {
    const pg = await PGlite.create();
    try {
      const conn = { query: (t: string, p?: unknown[]) => pg.query<Record<string, unknown>>(t, p), exec: async (q: string) => void (await pg.exec(q)) };
      await migrate(conn);
      await pg.query(
        "INSERT INTO users (id, email, password_hash, totp_secret, totp_pending, created_at, updated_at) VALUES ('u1', 'a@x.io', 'x', 'JBSWY3DPEHPK3PXP', NULL, 0, 0), ('u2', 'b@x.io', 'x', NULL, 'KRSXG5CTMVRXEZLU', 0, 0), ('u3', 'c@x.io', 'x', NULL, NULL, 0, 0)",
      );
      await sealPlainTotpSecrets(conn);
      const read = async () =>
        (await pg.query<{ id: string; totp_secret: string | null; totp_pending: string | null }>("SELECT id, totp_secret, totp_pending FROM users ORDER BY id")).rows;
      const [u1, u2, u3] = await read();
      expect(openTotpSecret("u1", u1.totp_secret!)).toBe("JBSWY3DPEHPK3PXP");
      expect(u1.totp_pending).toBeNull();
      expect(openTotpSecret("u2", u2.totp_pending!)).toBe("KRSXG5CTMVRXEZLU");
      expect(u3).toEqual({ id: "u3", totp_secret: null, totp_pending: null });
      // Opening the database again changes nothing.
      await sealPlainTotpSecrets(conn);
      expect(await read()).toEqual([u1, u2, u3]);
    } finally {
      await pg.close();
    }
  });

  it("numbers ? placeholders, leaving quoted text alone", () => {
    expect(toPositional("SELECT * FROM t WHERE a = ? AND b = '?' AND \"c?\" = ?")).toBe(
      "SELECT * FROM t WHERE a = $1 AND b = '?' AND \"c?\" = $2",
    );
  });
});

describe("responses", () => {
  it("keeps every Set-Cookie line and is never cached", async () => {
    const headers = new Headers();
    headers.append("Set-Cookie", "a=1; Path=/");
    headers.append("Set-Cookie", "b=; Max-Age=0");
    const res = json({ ok: true }, { headers });
    expect(res.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=; Max-Age=0"]);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(json({}, { headers: { "Retry-After": "5" } }).headers.get("Retry-After")).toBe("5");
  });
});

describe("admin console host", () => {
  const onConsole = () => (process.env.NEURALGTR_SURFACE = "admin");
  const onProduct = () => (process.env.NEURALGTR_SURFACE = "app");

  async function adminWithTotp() {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const { secret } = await beginTotpSetup(admin.id, PW);
    const { codes } = await enableTotp(admin.id, hotp(secret, stepAt(Date.now()) - 1), client);
    return { admin, secret, codes };
  }

  it("lets only admins with two-step sign-in in", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    await createUser({ email: "user@x.io", password: PW }, client);
    onConsole();
    await expect(signIn("user@x.io", PW, client)).rejects.toThrow(/admins only/);
    await expect(signIn("admin@x.io", PW, client)).rejects.toThrow(/strong sign-in/);
    process.env.NEURALGTR_ADMIN_MFA = "optional";
    expect((await signIn("admin@x.io", PW, client)).kind).toBe("session");
    expect(admin.role).toBe("admin");
  });

  it("keeps product and console sessions apart", async () => {
    const { admin, secret } = await adminWithTotp();
    onProduct();
    const p = await signIn("admin@x.io", PW, client);
    const product = (await completeMfa(p.token, hotp(secret, stepAt(Date.now())), client)).token;
    onConsole();
    const c = await signIn("admin@x.io", PW, client);
    const console = (await completeMfa(c.token, hotp(secret, stepAt(Date.now()) + 1), client)).token;
    // A product session (say, stolen from the chat) does not open the console, nor the other way round.
    expect(await userForSession(product)).toBeNull();
    expect((await userForSession(console))?.user.id).toBe(admin.id);
    onProduct();
    expect(await userForSession(console)).toBeNull();
    expect((await userForSession(product))?.user.id).toBe(admin.id);
    expect((await listSessions(admin.id)).map((s) => !!s.admin).sort()).toEqual([false, true]);
  });

  it("ends console sessions after an idle hour, 12 hours at most, or when no longer admin", async () => {
    const { admin, secret, codes } = await adminWithTotp();
    onConsole();
    const c = await signIn("admin@x.io", PW, client);
    const token = (await completeMfa(c.token, hotp(secret, stepAt(Date.now())), client)).token;
    const real = Date.now;
    try {
      Date.now = () => real() + ADMIN_IDLE_MS + 1000;
      expect(await userForSession(token)).toBeNull();
    } finally {
      Date.now = real;
    }
    const c2 = await signIn("admin@x.io", PW, client);
    const t2 = (await completeMfa(c2.token, codes[0], client)).token;
    try {
      // Used every 50 minutes, it still ends 12 hours after sign-in.
      let t = real();
      while (t < real() + ADMIN_MAX_MS - 50 * 60_000) {
        t += 50 * 60_000;
        Date.now = () => t;
        expect(await userForSession(t2)).not.toBeNull();
      }
      Date.now = () => real() + ADMIN_MAX_MS + 1000;
      expect(await userForSession(t2)).toBeNull();
    } finally {
      Date.now = real;
    }
    const c3 = await signIn("admin@x.io", PW, client);
    const t3 = (await completeMfa(c3.token, codes[1], client)).token;
    const other = await createUser({ email: "second@x.io", password: PW }, client);
    await adminUpdateUser(other.id, { role: "admin", staffRole: "admin" }, admin.id, client);
    await adminUpdateUser(admin.id, { role: "user" }, other.id, client);
    expect(await userForSession(t3)).toBeNull();
  });
});

describe("usage and limits", () => {
  it("counts requests and tokens, and enforces the daily limit", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io", password: PW }, client);
    await updateSettings({ dailyLimit: 2 });
    const s = await signIn("u@x.io", PW, client);
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${s.token}` } });
    expect(await gate(req(), { count: true })).toMatchObject({ user: { id: u.id } });
    await recordRequest(u.id, "gtr");
    await recordRequest(u.id, "gtr");
    await recordTokens(u.id, "gtr", 100, 20);
    expect(await requestsToday(u.id)).toBe(2);
    const blocked = await gate(req(), { count: true });
    expect(blocked).toBeInstanceOf(Response);
    expect((blocked as Response).status).toBe(429);
    const summary = await usageSummary(u);
    expect(summary).toMatchObject({ today: 2, limit: 2, totals: { requests: 2, promptTokens: 100, completionTokens: 20 } });
    expect((await adminStats()).requests.today).toBe(2);
  });

  it("lets guests through unless accounts are required", async () => {
    const req = new Request("http://localhost/api/chat", { method: "POST" });
    expect(await gate(req)).toMatchObject({ user: null });
    process.env.NEURALGTR_ACCOUNTS = "required";
    expect(((await gate(req)) as Response).status).toBe(401);
  });

  // The desktop update rollout (lib/desktop/rollout.ts): whole days up to the cap, a release version or nothing.
  it("keeps the rollout length and the released version only when they are ones", async () => {
    expect((await updateSettings({})).updateRolloutDays).toBe(7);
    expect((await updateSettings({ updateRolloutDays: 3 })).updateRolloutDays).toBe(3);
    for (const bad of [-1, 15, 2.5, "x"]) await expect(updateSettings({ updateRolloutDays: bad as number })).rejects.toThrow();
    expect((await updateSettings({ updateReleasedToAll: "0.4.1" })).updateReleasedToAll).toBe("0.4.1");
    for (const bad of ["v0.4.1", "latest", 4]) await expect(updateSettings({ updateReleasedToAll: bad as string })).rejects.toThrow();
    expect((await updateSettings({ updateReleasedToAll: null })).updateReleasedToAll).toBeNull();
  });

  it("limits messages per minute and replies at once, per account and per guest IP", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    await createUser({ email: "u@x.io", password: PW }, client);
    await updateSettings({ perMinute: 3, concurrent: 2 });
    const s = await signIn("u@x.io", PW, client);
    const asUser = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${s.token}` } });
    const asGuest = (ip: string) => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": ip } });

    // Two replies stream at once; the third waits, with Retry-After.
    const a = (await gate(asUser(), { count: true })) as Gate;
    const b = (await gate(asUser(), { count: true })) as Gate;
    const busy = (await gate(asUser(), { count: true })) as Response;
    expect(busy.status).toBe(429);
    expect(busy.headers.get("Retry-After")).toBe("5");
    expect(await busy.json()).toMatchObject({ concurrent: true });
    // Freeing a slot (twice is harmless) lets the next one in; that is the 3rd message this minute.
    a.release();
    a.release();
    const c = (await gate(asUser(), { count: true })) as Gate;
    expect(c.user?.email).toBe("u@x.io");
    b.release();
    c.release();
    const fast = (await gate(asUser(), { count: true })) as Response;
    expect(fast.status).toBe(429);
    expect(Number(fast.headers.get("Retry-After"))).toBeGreaterThan(50);

    // Guests are counted per IP, apart from the account and from each other.
    for (let i = 0; i < 3; i++) ((await gate(asGuest("10.0.0.1"), { count: true })) as Gate).release();
    expect(((await gate(asGuest("10.0.0.1"), { count: true })) as Response).status).toBe(429);
    expect(await gate(asGuest("10.0.0.2"), { count: true })).toMatchObject({ user: null });

    // Admins are never limited; 0 turns a limit off.
    const admin = await signIn("admin@x.io", PW, client);
    const asAdmin = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${admin.token}` } });
    for (let i = 0; i < 5; i++) expect(await gate(asAdmin(), { count: true })).toMatchObject({ user: { email: "admin@x.io" } });
    await updateSettings({ perMinute: 0, concurrent: 0 });
    for (let i = 0; i < 5; i++) expect(await gate(asUser(), { count: true })).toMatchObject({ user: { email: "u@x.io" } });
    await expect(updateSettings({ perMinute: -1 })).rejects.toThrow(/0-10000/);
  });

  it("gives the helper model routes a looser per-minute limit", async () => {
    const req = () => new Request("http://localhost/api/title", { method: "POST", headers: { "x-forwarded-for": "10.0.0.9" } });
    for (let i = 0; i < MODEL_ROUTE_PER_MINUTE; i++) expect(await gate(req())).toMatchObject({ user: null });
    expect(((await gate(req())) as Response).status).toBe(429);
  });

  it("gives tool steps their own looser per-minute limit, still held to replies at once", async () => {
    await updateSettings({ perMinute: 2, concurrent: 1 });
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": "10.0.0.7" } });
    for (let i = 0; i < STEP_PER_MINUTE; i++) ((await gate(req(), { count: true, step: true })) as Gate).release();
    expect(((await gate(req(), { count: true, step: true })) as Response).status).toBe(429);
    // Steps don't use up the message limit: a new message still goes through.
    const msg = (await gate(req(), { count: true })) as Gate;
    expect(msg).toMatchObject({ user: null });
    expect(((await gate(req(), { count: true, step: true })) as Response).status).toBe(429);
    msg.release();
  });

  it("applies the default rate limits by IP with accounts off", async () => {
    process.env.NEURALGTR_ACCOUNTS = "off";
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": "10.0.0.3" } });
    const held = [(await gate(req(), { count: true })) as Gate, (await gate(req(), { count: true })) as Gate];
    expect(held.every((g) => g.user === null)).toBe(true);
    expect(((await gate(req(), { count: true })) as Response).status).toBe(429);
  });

  it("blocks cross-site writes", async () => {
    const req = new Request("http://localhost/api/chat", { method: "POST", headers: { origin: "https://evil.example", host: "localhost" } });
    expect(((await gate(req)) as Response).status).toBe(403);
  });

  it("stops an account at its 5-hour and weekly model time, and says when it frees up", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io", password: PW }, client);
    await updateSettings({ allowanceWindow: 2, allowanceWeek: 3 });
    const s = await signIn("u@x.io", PW, client);
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${s.token}` } });

    const ok = (await gate(req(), { count: true })) as Gate;
    expect(ok.headers["RateLimit-Policy"]).toBe('"5h";q=120;w=18000, "week";q=180;w=604800');
    ok.release();
    await recordSpend(accountSubject(u.id), 2 * 60_000);
    const full = (await gate(req(), { count: true })) as Response;
    expect(full.status).toBe(429);
    const body = await full.json();
    // No `rateLimit` flag: the client shows the message instead of waiting hours to retry.
    expect(body).toMatchObject({ limit: true, allowance: "window", error: expect.stringMatching(/5-hour allowance.*frees up again in/) });
    expect(body.rateLimit).toBeUndefined();
    expect(Number(full.headers.get("Retry-After"))).toBeGreaterThan(4 * 3600);
    expect(full.headers.get("RateLimit")).toMatch(/"5h";r=0;/);

    // A model on the user's own key isn't metered, and Settings → Usage shows the meters.
    expect(await gate(req(), { count: true, hosted: false })).toMatchObject({ user: { id: u.id } });
    expect((await usageSummary(u)).allowance).toMatchObject({ window: { usedMs: 120_000 }, week: { usedMs: 120_000, limitMs: 180_000 } });

    // Past the weekly limit too, the later reset (the week's) is what's reported.
    await recordSpend(accountSubject(u.id), 60_000);
    expect(await ((await gate(req(), { count: true })) as Response).json()).toMatchObject({ allowance: "week" });
    // 0 turns both off.
    await updateSettings({ allowanceWindow: 0, allowanceWeek: 0 });
    expect(await gate(req(), { count: true })).toMatchObject({ user: { id: u.id } });
  });

  it("charges model time to the account and the site, and admins to the site only", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io", password: PW }, client);
    const s = await signIn("u@x.io", PW, client);
    const admin = await signIn("admin@x.io", PW, client);
    const as = (token: string) => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${token}` } });
    const g = (await gate(as(s.token), { count: true })) as Gate;
    g.charge(5_000);
    g.release();
    const a = (await gate(as(admin.token), { count: true })) as Gate;
    a.charge(7_000);
    await new Promise((r) => setTimeout(r, 20));
    const rows = await dbAll<{ subject: string; ms: number }>("SELECT subject, SUM(ms) AS ms FROM spend GROUP BY subject ORDER BY subject");
    expect(rows.map((r) => [r.subject, Number(r.ms)])).toEqual([
      [SITE, 12_000],
      [accountSubject(u.id), 5_000],
    ]);
  });

  it("gives guests a smaller allowance per network, stored only as a keyed hash", async () => {
    await updateSettings({ guestWindow: 1 });
    const guest = (ip: string) => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": ip } });
    await recordSpend(guestSubject("2001:db8:1:2::/64"), 60_000);
    // Another address in the same IPv6 /64 is the same guest.
    const r = (await gate(guest("2001:db8:1:2:ffff::9"), { count: true })) as Response;
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ allowance: "window", signIn: true });
    expect(await gate(guest("2001:db8:1:3::9"), { count: true })).toMatchObject({ user: null });
    const subjects = (await dbAll<{ subject: string }>("SELECT DISTINCT subject FROM spend")).map((x) => x.subject);
    expect(subjects.some((x) => x.includes("2001"))).toBe(false);
    expect((await allowanceStatus(guestSubject("2001:db8:1:2::/64"), true, { allowanceWindow: 30, allowanceWeek: 120, guestWindow: 1 } as never)).week).toBeNull();
  });

  it("holds the site to its monthly cap, guests first", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    await createUser({ email: "u@x.io", password: PW }, client);
    const s = await signIn("u@x.io", PW, client);
    await updateSettings({ siteMonthHours: 1 });
    const user = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${s.token}` } });
    const guest = () => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": "10.0.0.5" } });
    await recordSpend(null, 0.85 * 3600_000);
    expect(await ((await gate(guest(), { count: true })) as Response).json()).toMatchObject({ allowance: "site", signIn: true });
    ((await gate(user(), { count: true })) as Gate).release();
    await recordSpend(null, 0.2 * 3600_000);
    expect(await ((await gate(user(), { count: true })) as Response).json()).toMatchObject({ allowance: "site" });
    await expect(updateSettings({ siteMonthHours: -1 })).rejects.toThrow();
    await expect(updateSettings({ allowanceWindow: -1 })).rejects.toThrow();
  });

  it("tells an outdated desktop app or ngtr to update", async () => {
    // The minimum is read at startup; the default (unset) refuses nothing.
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { "user-agent": "NeuralGTR-Desktop/0.0.1 (darwin; arm64)" } });
    expect(await gate(req(), { count: true })).toMatchObject({ user: null });
    process.env.NEURALGTR_MIN_CLIENT = "desktop=0.2.0";
    try {
      vi.resetModules();
      const fresh = await import("./http");
      const r = (await fresh.gate(req(), { count: true })) as Response;
      expect(r.status).toBe(426);
      expect(await r.json()).toMatchObject({ upgrade: true, error: expect.stringMatching(/too old/) });
    } finally {
      delete process.env.NEURALGTR_MIN_CLIENT;
    }
  });

  it("reads the usage chunk from an SSE stream without changing it", async () => {
    const enc = new TextEncoder();
    const chunks = [
      'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tok',
      'ens":12,"completion_tokens":3,"total_tokens":15}}\n\ndata: [DONE]\n\n',
    ];
    const source = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    });
    let seen: unknown = undefined;
    const text = await new Response(meterStream(source, (u) => (seen = u))).text();
    expect(text).toBe(chunks.join(""));
    expect(seen).toEqual({ prompt_tokens: 12, completion_tokens: 3 });
  });

  it("reads llama-server's cached tokens and timings from the usage chunk", async () => {
    const chunk =
      'data: {"choices":[],"usage":{"prompt_tokens":900,"completion_tokens":40,"prompt_tokens_details":{"cached_tokens":800}},"timings":{"prompt_ms":95.5,"predicted_ms":1300,"cache_n":800}}\n\n';
    const source = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(chunk));
        c.close();
      },
    });
    let seen: unknown = undefined;
    await new Response(meterStream(source, (u) => (seen = u))).text();
    expect(seen).toEqual({ prompt_tokens: 900, completion_tokens: 40, cached_tokens: 800, timings: { prompt_ms: 95.5, predicted_ms: 1300 } });
  });
});
