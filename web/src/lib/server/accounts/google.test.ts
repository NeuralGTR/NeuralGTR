import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetDatabaseForTests, all, get, run } from "./db";
import { resetRateLimitsForTests } from "./http";
import {
  completeGoogle,
  createUser,
  linkGoogle,
  markReauthenticated,
  recentlyReauthenticated,
  startSession,
  unlinkGoogle,
  updateSettings,
  userForSession,
  type OAuthState,
} from "./store";
import { finishGoogle, startGoogle } from "./google";
import { createInvite } from "./invites";
import { sha256 } from "./crypto";
import { POST as linkRoute } from "@/app/api/account/google/route";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
const CLIENT_ID = "test-client.apps.googleusercontent.com";

const request = (path = "/api/auth/google/callback") => new Request(`http://localhost:3000${path}`);

/** A real-shaped Google reply: three base64url parts, only the middle one matters. */
const idToken = (payload: Record<string, unknown>) =>
  `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;

const payload = (sub: string, email: string, nonce: string, extra: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  exp: Math.floor(Date.now() / 1000) + 600,
  nonce,
  sub,
  email,
  email_verified: true,
  name: "Sam Google",
  ...extra,
});

const stubGoogle = (token: string) => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id_token: token }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const state = (over: Partial<OAuthState> = {}): OAuthState => ({
  id: "state",
  purpose: "signin",
  user_id: null,
  nonce: "nonce",
  verifier: "verifier",
  next: "/app",
  invite: "",
  accept_terms: 0,
  created_at: Date.now(),
  expires_at: Date.now() + 60_000,
  ...over,
});

const claims = (sub: string, email: string) => ({ sub, email, name: "Sam Google" });

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  vi.unstubAllGlobals();
  process.env.NEURALGTR_GOOGLE_CLIENT_ID = CLIENT_ID;
  process.env.NEURALGTR_GOOGLE_CLIENT_SECRET = "test-secret";
  process.env.NEURALGTR_ADMIN_EMAILS = "boss@x.io";
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
  delete process.env.NEURALGTR_ACCOUNTS;
});

describe("Google round trip", () => {
  it("starts at Google with PKCE, state and nonce, and the state works once and only with its cookie", async () => {
    const { url, token } = await startGoogle("signin", { next: "/app" }, request());
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(parsed.searchParams.get("scope")).toBe("openid email profile");
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("state")).toBe(token);
    const nonce = parsed.searchParams.get("nonce")!;

    stubGoogle(idToken(payload("sub-1", "a@x.io", nonce)));
    await expect(finishGoogle(token, "another-cookie", "code", request())).rejects.toMatchObject({ code: "expired" });
    // The wrong cookie did not use the row up.
    const first = await finishGoogle(token, token, "code", request());
    expect(first.claims).toMatchObject({ sub: "sub-1", email: "a@x.io" });
    await expect(finishGoogle(token, token, "code", request())).rejects.toMatchObject({ code: "expired" });
  });

  it("refuses a wrong issuer, audience, nonce or an expired token", async () => {
    const breakClaim = async (extra: (nonce: string) => Record<string, unknown>) => {
      const started = await startGoogle("signin", {}, request());
      const nonce = new URL(started.url).searchParams.get("nonce")!;
      stubGoogle(idToken({ ...payload("s", "a@x.io", nonce), ...extra(nonce) }));
      await expect(finishGoogle(started.token, started.token, "code", request())).rejects.toMatchObject({ code: "failed" });
      await run("DELETE FROM oauth_states");
    };
    await breakClaim(() => ({ iss: "https://evil.example" }));
    await breakClaim(() => ({ aud: "someone-else" }));
    await breakClaim(() => ({ nonce: "not-the-nonce" }));
    await breakClaim(() => ({ exp: Math.floor(Date.now() / 1000) - 10 }));
  });

  it("refuses an unverified email", async () => {
    const started = await startGoogle("signin", {}, request());
    const nonce = new URL(started.url).searchParams.get("nonce")!;
    stubGoogle(idToken(payload("s", "a@x.io", nonce, { email_verified: false })));
    await expect(finishGoogle(started.token, started.token, "code", request())).rejects.toMatchObject({ code: "unverified" });
  });
});

describe("Google sign-in", () => {
  it("signs in a known Google account and records how", async () => {
    const user = await createUser({ email: "a@x.io", password: PW }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    const outcome = await completeGoogle(state(), claims("sub-1", "a@x.io"), client);
    expect(outcome.kind).toBe("session");
    if (outcome.kind !== "session") return;
    const session = await userForSession(outcome.token, client);
    expect(session?.user.id).toBe(user.id);
    expect(session?.method).toBe("google");
  });

  it("never links an existing email on its own", async () => {
    await createUser({ email: "a@x.io", password: PW }, client);
    await expect(completeGoogle(state(), claims("unknown-sub", "a@x.io"), client)).rejects.toMatchObject({ code: "email_exists" });
    expect(await get("SELECT 1 FROM user_identities WHERE subject = ?", "unknown-sub")).toBeUndefined();
  });

  it("asks for the two-step code when it is on", async () => {
    const user = await createUser({ email: "a@x.io", password: PW }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    await run("UPDATE users SET totp_secret = 'SECRET' WHERE id = ?", user.id);
    expect((await completeGoogle(state(), claims("sub-1", "a@x.io"), client)).kind).toBe("mfa");
  });

  it("refuses a suspended account and the admin console", async () => {
    const user = await createUser({ email: "a@x.io", password: PW }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    await run("UPDATE users SET status = 'suspended' WHERE id = ?", user.id);
    await expect(completeGoogle(state(), claims("sub-1", "a@x.io"), client)).rejects.toMatchObject({ code: "blocked" });

    await run("UPDATE users SET status = 'active' WHERE id = ?", user.id);
    process.env.NEURALGTR_SURFACE = "admin";
    await expect(completeGoogle(state(), claims("sub-1", "a@x.io"), client)).rejects.toMatchObject({ code: "blocked" });
  });

  it("sends an unknown Google account to the create step, and honours sign-up settings and the Terms", async () => {
    expect((await completeGoogle(state(), claims("new", "new@x.io"), client)).kind).toBe("create");

    await updateSettings({ signup: "closed" });
    await expect(completeGoogle(state(), claims("new", "new@x.io"), client)).rejects.toMatchObject({ code: "closed" });

    await updateSettings({ signup: "invite" });
    await expect(
      completeGoogle(state({ purpose: "signup", accept_terms: 1 }), claims("new", "new@x.io"), client),
    ).rejects.toMatchObject({ code: "invite" });

    await expect(
      completeGoogle(state({ purpose: "signup", accept_terms: 0 }), claims("new", "new@x.io"), client),
    ).rejects.toMatchObject({ code: "terms" });
  });

  it("creates the account from the sign-up step with an invite and the Terms agreed", async () => {
    const boss = await createUser({ email: "boss@x.io", password: PW }, client);
    await updateSettings({ signup: "invite" });
    const invite = await createInvite(boss.id, {}, client);
    const outcome = await completeGoogle(
      state({ purpose: "signup", accept_terms: 1, invite: invite.code }),
      claims("new-sub", "new@x.io"),
      client,
    );
    expect(outcome.kind).toBe("session");
    const user = await get<{ id: string; terms_version: string }>("SELECT id, terms_version FROM users WHERE email = ?", "new@x.io");
    expect(user?.terms_version).toBeTruthy();
    expect(await get("SELECT 1 FROM user_identities WHERE subject = ?", "new-sub")).toBeTruthy();
  });
});

describe("connecting and disconnecting", () => {
  it("links only for the account that started the round trip", async () => {
    const a = await createUser({ email: "a@x.io", password: PW }, client);
    const b = await createUser({ email: "b@x.io", password: PW }, client);
    const st = state({ purpose: "link", user_id: a.id });
    await expect(
      completeGoogle(st, claims("sub-1", "g@x.io"), client, { userId: b.id, sessionId: "session" }),
    ).rejects.toMatchObject({ code: "expired" });
    expect(await get("SELECT 1 FROM user_identities WHERE subject = ?", "sub-1")).toBeUndefined();
    expect((await completeGoogle(st, claims("sub-1", "g@x.io"), client, { userId: a.id, sessionId: "session" })).kind).toBe(
      "linked",
    );
  });

  it("a fresh Google sign-in marks the session for the changes that need one", async () => {
    const user = await createUser({ email: "a@x.io", name: "Sam" }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    const token = await startSession(user, client, "google");
    const session = await userForSession(token, client);
    expect(await recentlyReauthenticated(session!.sessionId)).toBe(false);
    const outcome = await completeGoogle(
      state({ purpose: "reauth", user_id: user.id }),
      claims("sub-1", "a@x.io"),
      client,
      { userId: user.id, sessionId: session!.sessionId },
    );
    expect(outcome.kind).toBe("reauth");
    expect(await recentlyReauthenticated(session!.sessionId)).toBe(true);
  });

  it("needs the password to connect, and refuses a Google account on another NeuralGTR account", async () => {
    const user = await createUser({ email: "a@x.io", password: PW }, client);
    const token = await startSession(user, client, "password");

    const denied = await linkRoute(
      new Request("http://localhost:3000/api/account/google", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `ngtr_session=${token}` },
        body: JSON.stringify({ action: "link" }),
      }),
    );
    expect(denied.status).toBe(403);

    const allowed = await linkRoute(
      new Request("http://localhost:3000/api/account/google", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `ngtr_session=${token}` },
        body: JSON.stringify({ action: "link", password: PW }),
      }),
    );
    expect(allowed.status).toBe(200);
    expect(((await allowed.json()) as { url: string }).url).toContain("accounts.google.com");

    const other = await createUser({ email: "b@x.io", password: PW }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    await expect(linkGoogle(claims("sub-1", "a@x.io"), other.id, client)).rejects.toMatchObject({ code: "other_linked" });
  });

  it("refuses to disconnect without a password, even after a fresh sign-in", async () => {
    const user = await createUser({ email: "a@x.io", name: "Sam" }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    const token = await startSession(user, client, "google");
    const session = await userForSession(token, client);
    await markReauthenticated(session!.sessionId);
    await expect(unlinkGoogle(user.id, "", client, session!.sessionId)).rejects.toMatchObject({ code: "only_way" });
  });

  it("disconnecting rotates this device's session and signs out the others", async () => {
    const user = await createUser({ email: "a@x.io", password: PW }, client);
    await linkGoogle(claims("sub-1", "a@x.io"), user.id, client);
    const keep = await startSession(user, client, "password");
    const other = await startSession(user, client, "password");
    const session = await userForSession(keep, client);
    const result = await unlinkGoogle(user.id, PW, client, session!.sessionId);
    expect(result.token).toBeTruthy();
    expect(await userForSession(keep, client)).toBeNull();
    expect(await userForSession(other, client)).toBeNull();
    expect((await userForSession(result.token, client))?.user.id).toBe(user.id);
    expect(await get("SELECT 1 FROM user_identities WHERE user_id = ?", user.id)).toBeUndefined();
  });

  it("applies its migration on top of the last one", async () => {
    const columns = await all<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'sessions'",
    );
    expect(columns.map((c) => c.column_name)).toContain("reauth_at");
    expect(await get("SELECT to_regclass('public.user_identities') AS name")).toBeTruthy();
    expect(await get("SELECT to_regclass('public.oauth_states') AS name")).toBeTruthy();
    // The state rows are keyed on a hash, never on the cookie token itself.
    const started = await startGoogle("signin", {}, request());
    expect(await get("SELECT id FROM oauth_states WHERE id = ?", started.token)).toBeUndefined();
    expect(await get("SELECT id FROM oauth_states WHERE id = ?", sha256(started.token))).toBeTruthy();
  });
});
