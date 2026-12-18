import { describe, expect, it } from "vitest";

import {
  AUTH_ORIGIN,
  DYNAMIC_CLIENT,
  PLAN_SCOPE,
  authorizeUrl,
  checkClaims,
  planConnectionOn,
  planErrorKey,
  planModels,
  planSignInOn,
  readPlanCallback,
  readTokens,
  startPlan,
  transition,
  viewOf,
  type PlanState,
  type PlanTokens,
} from "./chatgpt-plan-rules";

/** The ChatGPT plan sign-in's contract (docs/product/providers.md#chatgpt-plan), as tables. */

const tokens = (over: Partial<PlanTokens> = {}): PlanTokens => ({ accessToken: "a1", refreshToken: "r1", idToken: "i1", expiresAt: 10_000, scopes: ["openid", PLAN_SCOPE], ...over });
const account = { clientId: "oaiapp_1", sub: "user-1", email: "person@example.com" };
const signedIn: PlanState = { status: "signed-in", attempt: 1, account, tokens: tokens() };

describe("the setting", () => {
  it.each([
    [{ NEURALGTR_PLAN_SIGNIN: "1" }, true],
    [{ NEURALGTR_PLAN_SIGNIN: "true" }, false],
    [{}, false],
  ])("%j → %s", (env, on) => expect(planSignInOn(env)).toBe(on));
});

describe("the sign-in page's address", () => {
  const params = (clientId: string | null) => new URL(authorizeUrl({ clientId, hostId: "urn:uuid:h", port: 4321, state: "s", nonce: "n", challenge: "c" })).searchParams;
  it("registers on the first sign-in with the app's name, PKCE, the plan scope and a 127.0.0.1 return", () => {
    const q = params(null);
    expect(Object.fromEntries(q)).toMatchObject({
      client_id: DYNAMIC_CLIENT,
      agent_name_hint: "NeuralGTR",
      redirect_uri: "http://127.0.0.1:4321/auth/callback",
      code_challenge_method: "S256",
      code_challenge: "c",
      state: "s",
      nonce: "n",
      ext_agent_host_id: "urn:uuid:h",
      resource: "https://api.openai.com/v1",
    });
    expect(q.get("scope")?.split(" ")).toContain(PLAN_SCOPE);
  });
  it("signs in again with the issued client and no name", () => {
    const q = params("oaiapp_1");
    expect(q.get("client_id")).toBe("oaiapp_1");
    expect(q.has("agent_name_hint")).toBe(false);
  });
});

describe("the browser's return", () => {
  const url = (q: string, path = "/auth/callback") => new URL(`http://127.0.0.1:4321${path}?${q}`);
  it.each([
    ["another path", url("state=s&code=c", "/favicon.ico"), null, null],
    ["someone else's state", url("state=x&code=c&client_id=oaiapp_1"), null, { error: "planStateMismatch" }],
    ["declined", url("state=s&error=access_denied"), null, { error: "planDeclined" }],
    ["another error", url("state=s&error=server_error"), null, { error: "planFailed" }],
    ["no code", url("state=s&client_id=oaiapp_1"), null, { error: "planFailed" }],
    ["a new registration", url("state=s&code=c&client_id=oaiapp_1"), null, { code: "c", clientId: "oaiapp_1" }],
    ["the registration kept here", url("state=s&code=c"), "oaiapp_1", { code: "c", clientId: "oaiapp_1" }],
    ["a client other than the one kept", url("state=s&code=c&client_id=oaiapp_2"), "oaiapp_1", { error: "planFailed" }],
    ["no client at all", url("state=s&code=c"), null, { error: "planFailed" }],
    ["the registration placeholder", url(`state=s&code=c&client_id=${DYNAMIC_CLIENT}`), null, { error: "planFailed" }],
  ])("%s", (_, u, saved, want) => expect(readPlanCallback(u, "s", saved)).toEqual(want));
});

describe("token answers", () => {
  it.each([
    ["a whole answer", { access_token: "a", refresh_token: "r", id_token: "i", expires_in: 3600, scope: `openid ${PLAN_SCOPE}` }, undefined, { accessToken: "a", refreshToken: "r", idToken: "i", expiresAt: 1000 + 3_600_000, scopes: ["openid", PLAN_SCOPE] }],
    ["a refresh that keeps the earlier id token and scopes", { access_token: "a2", refresh_token: "r2", expires_in: 60 }, tokens(), { accessToken: "a2", refreshToken: "r2", idToken: "i1", expiresAt: 61_000, scopes: ["openid", PLAN_SCOPE] }],
    ["an error", { error: "invalid_grant" }, undefined, { error: "invalid_grant" }],
    ["no refresh token", { access_token: "a", id_token: "i" }, undefined, { error: "invalid_response" }],
    ["not JSON", null, undefined, { error: "invalid_response" }],
  ])("%s", (_, json, previous, want) => expect(readTokens(json, 1000, previous)).toEqual(want));
});

describe("ID token claims", () => {
  const good = { iss: AUTH_ORIGIN, aud: "oaiapp_1", exp: 1000, nonce: "n", sub: "user-1" };
  it.each([
    ["good", good, null],
    ["audience in a list", { ...good, aud: ["x", "oaiapp_1"] }, null],
    ["another issuer", { ...good, iss: "https://evil.example" }, "issuer"],
    ["another client", { ...good, aud: "oaiapp_2" }, "audience"],
    ["expired", { ...good, exp: 1 }, "expired"],
    ["another nonce", { ...good, nonce: "x" }, "nonce"],
    ["no subject", { ...good, sub: "" }, "subject"],
  ])("%s", (_, claims, want) => expect(checkClaims(claims, { clientId: "oaiapp_1", nonce: "n", now: 500_000 })).toBe(want));
});

describe("the plan's answers", () => {
  it("lists only the models meant to be listed", () => {
    expect(planModels({ models: [{ slug: "gpt-a", visibility: "list" }, { slug: "gpt-hidden", visibility: "hide" }, { slug: "gpt-b" }, { nope: 1 }] })).toEqual([
      { id: "gpt-a", vision: true },
      { id: "gpt-b", vision: true },
    ]);
    expect(planModels({ data: [] })).toEqual([]);
  });
  it.each([
    [429, '{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}', "usageLimit"],
    [403, '{"error":{"code":"subscription_sharing_user_not_eligible"}}', "notEligible"],
    [503, '{"error":{"code":"subscription_sharing_usage_unavailable"}}', "unavailable"],
    [401, '{"error":{"code":"subscription_sharing_invalid_user"}}', "signInAgain"],
    [403, '{"error":{"code":"chatpass_v2_scope_not_authorized"}}', "signInAgain"],
    [401, '{"detail":"no"}', "signInAgain"],
    [400, '{"error":{"code":"subscription_sharing_unsupported_capability","message":"x"}}', null],
  ])("%i %s → %s", (status, body, key) => expect(planErrorKey(status, body)).toBe(key));
});

describe("the lifecycle", () => {
  it("signs in once per attempt and ignores a stale or foreign result", () => {
    const start = transition(startPlan(null), { type: "start" });
    expect(start.state).toEqual({ status: "waiting", attempt: 1 });
    expect(start.effects).toEqual([{ type: "listen", attempt: 1 }]);
    expect(transition(start.state, { type: "start" }).state).toBe(start.state);
    expect(transition(start.state, { type: "approved", attempt: 0, account, tokens: tokens() }).state).toBe(start.state);
    const done = transition(start.state, { type: "approved", attempt: 1, account, tokens: tokens() });
    expect(done.state.status).toBe("signed-in");
    expect(done.effects).toEqual([{ type: "stop", attempt: 1 }, { type: "save" }]);
  });

  it("ends every attempt in a state", () => {
    const waiting: PlanState = { status: "waiting", attempt: 2 };
    expect(transition(waiting, { type: "failed", attempt: 2, error: "planTimedOut" }).state).toEqual({ status: "signed-out", attempt: 2, error: "planTimedOut" });
    expect(transition(waiting, { type: "cancel" }).state).toEqual({ status: "signed-out", attempt: 2, error: null });
    expect(transition(waiting, { type: "sign-out" }).effects).toEqual([{ type: "stop", attempt: 2 }]);
  });

  it("keeps only the refresh of the current tokens, and signs out when the refresh token is done", () => {
    expect(transition(signedIn, { type: "refreshed", from: "old", tokens: tokens({ accessToken: "a2" }) }).state).toBe(signedIn);
    const fresh = transition(signedIn, { type: "refreshed", from: "r1", tokens: tokens({ accessToken: "a2", refreshToken: "r2" }) });
    expect(fresh.effects).toEqual([{ type: "save" }]);
    expect(transition(fresh.state, { type: "ended", from: "r1", error: "planExpired" }).state).toBe(fresh.state);
    expect(transition(fresh.state, { type: "ended", from: "r2", error: "planExpired" })).toEqual({ state: { status: "signed-out", attempt: 1, error: "planExpired" }, effects: [{ type: "clear" }] });
  });

  it("revokes and clears on sign-out, and before signing in again", () => {
    const revoke = { type: "revoke", account, refreshToken: "r1" };
    expect(transition(signedIn, { type: "sign-out" }).effects).toEqual([revoke, { type: "clear" }]);
    expect(transition(signedIn, { type: "start" }).effects).toEqual([revoke, { type: "clear" }, { type: "listen", attempt: 2 }]);
  });

  it("offers the plan only while it is on, signed in and allowed to use the plan; the view never has a token", () => {
    expect(planConnectionOn(signedIn, true)).toBe(true);
    expect(planConnectionOn(signedIn, false)).toBe(false);
    expect(planConnectionOn({ ...signedIn, tokens: tokens({ scopes: ["openid"] }) }, true)).toBe(false);
    const v = viewOf(signedIn, true, false);
    expect(v).toMatchObject({ status: "signed-in", email: "person@example.com", planUsage: true, welcomed: false });
    expect(JSON.stringify(v)).not.toMatch(/a1|r1|i1/);
  });
});
