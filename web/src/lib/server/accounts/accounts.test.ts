import { beforeEach, describe, expect, it } from "vitest";

import { meterStream } from "@/lib/usage-meter";
import { normalizeEmail, passwordProblem } from "@/lib/accounts/validate";

import { adminStats, listUsers } from "./admin";
import { hashPassword, verifyPassword } from "./crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDatabase, resetDatabaseForTests } from "./db";
import { MODEL_ROUTE_PER_MINUTE, gate, json, resetRateLimitsForTests, type Gate } from "./http";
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
import { base32Decode, base32Encode, hotp, stepAt, verifyTotp } from "./totp";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";

beforeEach(() => {
  resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ADMIN_EMAILS;
  delete process.env.NEURALGTR_ACCOUNTS;
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
});

describe("validation", () => {
  it("normalizes emails and rejects junk", () => {
    expect(normalizeEmail("  Sam@Example.COM ")).toBe("sam@example.com");
    expect(normalizeEmail("not-an-email")).toBeNull();
  });
  it("asks for long passwords, not composition rules", () => {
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
  it("matches the RFC 6238 TOTP test vector", () => {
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
    updateSettings({ signup: "closed" });
    await expect(createUser({ email: "c@x.io", password: PW }, client)).rejects.toThrow(/closed/);
    updateSettings({ signup: "invite" });
    await expect(createUser({ email: "c@x.io", password: PW }, client)).rejects.toThrow(/invite/);
    const admin = (await signIn("a@x.io", PW, client)) as { user: { id: string } };
    const inv = createInvite(admin.user.id, { maxUses: 1 }, client);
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
    const s1 = userForSession(one.token)!;
    expect(s1.user.id).toBe(u.id);
    expect(listSessions(u.id)).toHaveLength(2);
    await changePassword(u.id, PW, "a brand new password", client, s1.sessionId);
    expect(userForSession(one.token)).not.toBeNull();
    expect(userForSession(two.token)).toBeNull();
  });

  it("requires a TOTP or recovery code once two-step verification is on", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const { secret } = await beginTotpSetup(u.id, PW);
    // Enable with the previous step's code, so the current one is still unused for sign-in.
    const codes = enableTotp(u.id, hotp(secret, stepAt(Date.now()) - 1), client);
    expect(codes).toHaveLength(10);
    const first = await signIn("a@x.io", PW, client);
    expect(first.kind).toBe("mfa");
    expect(() => completeMfa(first.token, "000000", client)).toThrow(AccountError);
    const ok = completeMfa(first.token, hotp(secret, stepAt(Date.now())), client);
    expect(userForSession(ok.token)?.user.id).toBe(u.id);
    // The same code can't be replayed; a recovery code works once.
    const second = await signIn("a@x.io", PW, client);
    expect(() => completeMfa(second.token, hotp(secret, stepAt(Date.now())), client)).toThrow(/not right/);
    expect(completeMfa(second.token, codes[0].toUpperCase(), client).user.id).toBe(u.id);
    const third = await signIn("a@x.io", PW, client);
    expect(() => completeMfa(third.token, codes[0], client)).toThrow(/not right/);
  });

  it("needs the password to start two-step setup", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    await expect(beginTotpSetup(u.id, "not my password")).rejects.toThrow(/password is not right/);
  });

  it("caps wrong two-step codes per account, across restarted sign-ins", async () => {
    const u = await createUser({ email: "a@x.io", password: PW }, client);
    const { secret } = await beginTotpSetup(u.id, PW);
    enableTotp(u.id, hotp(secret, stepAt(Date.now()) - 1), client);
    for (let i = 0; i < 10; i++) {
      const c = await signIn("a@x.io", PW, { ...client, ip: `10.0.0.${i}` });
      expect(() => completeMfa(c.token, "000000", client)).toThrow(/not right/);
    }
    const last = await signIn("a@x.io", PW, client);
    // Even the right code waits now.
    expect(() => completeMfa(last.token, hotp(secret, stepAt(Date.now())), client)).toThrow(/Too many wrong codes/);
  });

  it("resets a password with a one-time admin link", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io" }, client, admin.id);
    const { token } = createResetToken(u.id, admin.id, client);
    await resetPassword(token, "my own new password", client);
    expect((await signIn("u@x.io", "my own new password", client)).kind).toBe("session");
    await expect(resetPassword(token, "again new password", client)).rejects.toThrow(/expired or was already used/);
  });

  it("suspends (signing out), and never removes the last admin", async () => {
    const admin = await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io", password: PW }, client);
    const s = await signIn("u@x.io", PW, client);
    adminUpdateUser(u.id, { status: "suspended", reason: "spam" }, admin.id, client);
    expect(userForSession(s.token)).toBeNull();
    await expect(signIn("u@x.io", PW, client)).rejects.toThrow(/suspended: spam/);
    expect(() => adminUpdateUser(admin.id, { role: "user" }, admin.id, client)).toThrow(/only active admin/);
    expect(() => adminDeleteUser(admin.id, admin.id, client)).toThrow(/only active admin/);
    adminUpdateUser(u.id, { status: "active", role: "admin" }, admin.id, client);
    adminUpdateUser(admin.id, { role: "user" }, u.id, client);
    expect(listUsers({ role: "admin" }).items.map((x) => x.email)).toEqual(["u@x.io"]);
  });
});

describe("database", () => {
  it("migrates once when two processes open the same file", () => {
    const dir = mkdtempSync(join(tmpdir(), "ngtr-db-"));
    try {
      const a = openDatabase(join(dir, "x.db"));
      const b = openDatabase(join(dir, "x.db"));
      const v = (d: typeof a) => (d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
      expect(v(a)).toBeGreaterThanOrEqual(3);
      expect(v(b)).toBe(v(a));
      a.close();
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("responses", () => {
  it("keeps every Set-Cookie line and is never cached", () => {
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
    const codes = enableTotp(admin.id, hotp(secret, stepAt(Date.now()) - 1), client);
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
    const product = completeMfa(p.token, hotp(secret, stepAt(Date.now())), client).token;
    onConsole();
    const c = await signIn("admin@x.io", PW, client);
    const console = completeMfa(c.token, hotp(secret, stepAt(Date.now()) + 1), client).token;
    // A product session (say, stolen from the chat) does not open the console, nor the other way round.
    expect(userForSession(product)).toBeNull();
    expect(userForSession(console)?.user.id).toBe(admin.id);
    onProduct();
    expect(userForSession(console)).toBeNull();
    expect(userForSession(product)?.user.id).toBe(admin.id);
    expect(listSessions(admin.id).map((s) => !!s.admin).sort()).toEqual([false, true]);
  });

  it("ends console sessions after an idle hour, 12 hours at most, or when no longer admin", async () => {
    const { admin, secret, codes } = await adminWithTotp();
    onConsole();
    const c = await signIn("admin@x.io", PW, client);
    const token = completeMfa(c.token, hotp(secret, stepAt(Date.now())), client).token;
    const real = Date.now;
    try {
      Date.now = () => real() + ADMIN_IDLE_MS + 1000;
      expect(userForSession(token)).toBeNull();
    } finally {
      Date.now = real;
    }
    const c2 = await signIn("admin@x.io", PW, client);
    const t2 = completeMfa(c2.token, codes[0], client).token;
    try {
      // Used every 50 minutes, it still ends 12 hours after sign-in.
      let t = real();
      while (t < real() + ADMIN_MAX_MS - 50 * 60_000) {
        t += 50 * 60_000;
        Date.now = () => t;
        expect(userForSession(t2)).not.toBeNull();
      }
      Date.now = () => real() + ADMIN_MAX_MS + 1000;
      expect(userForSession(t2)).toBeNull();
    } finally {
      Date.now = real;
    }
    const c3 = await signIn("admin@x.io", PW, client);
    const t3 = completeMfa(c3.token, codes[1], client).token;
    const other = await createUser({ email: "second@x.io", password: PW }, client);
    adminUpdateUser(other.id, { role: "admin" }, admin.id, client);
    adminUpdateUser(admin.id, { role: "user" }, other.id, client);
    expect(userForSession(t3)).toBeNull();
  });
});

describe("usage and limits", () => {
  it("counts requests and tokens, and enforces the daily limit", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    const u = await createUser({ email: "u@x.io", password: PW }, client);
    updateSettings({ dailyLimit: 2 });
    const s = await signIn("u@x.io", PW, client);
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${s.token}` } });
    expect(gate(req(), { count: true })).toMatchObject({ user: { id: u.id } });
    recordRequest(u.id, "gtr");
    recordRequest(u.id, "gtr");
    recordTokens(u.id, "gtr", 100, 20);
    expect(requestsToday(u.id)).toBe(2);
    const blocked = gate(req(), { count: true });
    expect(blocked).toBeInstanceOf(Response);
    expect((blocked as Response).status).toBe(429);
    const summary = usageSummary(u);
    expect(summary).toMatchObject({ today: 2, limit: 2, totals: { requests: 2, promptTokens: 100, completionTokens: 20 } });
    expect(adminStats().requests.today).toBe(2);
  });

  it("lets guests through unless accounts are required", () => {
    const req = new Request("http://localhost/api/chat", { method: "POST" });
    expect(gate(req)).toMatchObject({ user: null });
    process.env.NEURALGTR_ACCOUNTS = "required";
    expect((gate(req) as Response).status).toBe(401);
  });

  it("limits messages per minute and replies at once, per account and per guest IP", async () => {
    await createUser({ email: "admin@x.io", password: PW }, client);
    await createUser({ email: "u@x.io", password: PW }, client);
    updateSettings({ perMinute: 3, concurrent: 2 });
    const s = await signIn("u@x.io", PW, client);
    const asUser = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${s.token}` } });
    const asGuest = (ip: string) => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": ip } });

    // Two replies stream at once; the third waits, with Retry-After.
    const a = gate(asUser(), { count: true }) as Gate;
    const b = gate(asUser(), { count: true }) as Gate;
    const busy = gate(asUser(), { count: true }) as Response;
    expect(busy.status).toBe(429);
    expect(busy.headers.get("Retry-After")).toBe("5");
    expect(await busy.json()).toMatchObject({ concurrent: true });
    // Freeing a slot (twice is harmless) lets the next one in; that is the 3rd message this minute.
    a.release();
    a.release();
    const c = gate(asUser(), { count: true }) as Gate;
    expect(c.user?.email).toBe("u@x.io");
    b.release();
    c.release();
    const fast = gate(asUser(), { count: true }) as Response;
    expect(fast.status).toBe(429);
    expect(Number(fast.headers.get("Retry-After"))).toBeGreaterThan(50);

    // Guests are counted per IP, apart from the account and from each other.
    for (let i = 0; i < 3; i++) (gate(asGuest("10.0.0.1"), { count: true }) as Gate).release();
    expect((gate(asGuest("10.0.0.1"), { count: true }) as Response).status).toBe(429);
    expect(gate(asGuest("10.0.0.2"), { count: true })).toMatchObject({ user: null });

    // Admins are never limited; 0 turns a limit off.
    const admin = await signIn("admin@x.io", PW, client);
    const asAdmin = () => new Request("http://localhost/api/chat", { method: "POST", headers: { cookie: `ngtr_session=${admin.token}` } });
    for (let i = 0; i < 5; i++) expect(gate(asAdmin(), { count: true })).toMatchObject({ user: { email: "admin@x.io" } });
    updateSettings({ perMinute: 0, concurrent: 0 });
    for (let i = 0; i < 5; i++) expect(gate(asUser(), { count: true })).toMatchObject({ user: { email: "u@x.io" } });
    expect(() => updateSettings({ perMinute: -1 })).toThrow(/0-10000/);
  });

  it("gives the helper model routes a looser per-minute limit", () => {
    const req = () => new Request("http://localhost/api/title", { method: "POST", headers: { "x-forwarded-for": "10.0.0.9" } });
    for (let i = 0; i < MODEL_ROUTE_PER_MINUTE; i++) expect(gate(req())).toMatchObject({ user: null });
    expect((gate(req()) as Response).status).toBe(429);
  });

  it("applies the default rate limits by IP with accounts off", () => {
    process.env.NEURALGTR_ACCOUNTS = "off";
    const req = () => new Request("http://localhost/api/chat", { method: "POST", headers: { "x-forwarded-for": "10.0.0.3" } });
    const held = [gate(req(), { count: true }) as Gate, gate(req(), { count: true }) as Gate];
    expect(held.every((g) => g.user === null)).toBe(true);
    expect((gate(req(), { count: true }) as Response).status).toBe(429);
  });

  it("blocks cross-site writes", () => {
    const req = new Request("http://localhost/api/chat", { method: "POST", headers: { origin: "https://evil.example", host: "localhost" } });
    expect((gate(req) as Response).status).toBe(403);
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
});
