import { describe, expect, it } from "vitest";

import { accountOrigin, desktopUserAgent, forwardsToAccount, linkPageUrl, readCallback, sessionFromSetCookie, startAccount, transition, viewOf, type AccountEvent, type AccountState } from "./account-rules";

const S = "https://neuralgtr.example";
const user = { id: "u1", email: "a@example.com", name: "A" };
const run = (events: AccountEvent[], from: AccountState = startAccount(S)) =>
  events.reduce<{ state: AccountState; effects: string[] }>(
    (acc, ev) => {
      const r = transition(acc.state, ev);
      return { state: r.state, effects: [...acc.effects, ...r.effects.map((e) => e.type)] };
    },
    { state: from, effects: [] },
  );
const start: AccountEvent = { type: "start", server: S };

describe("desktop sign-in lifecycle", () => {
  it.each<[string, AccountEvent[], AccountState["status"], string[]]>([
    ["the whole way", [start, { type: "approved", attempt: 1, token: "t", user }], "signed-in", ["listen", "stop", "save"]],
    ["turned down in the browser", [start, { type: "failed", attempt: 1, error: "Not allowed" }], "signed-out", ["listen", "stop"]],
    ["cancelled while waiting", [start, { type: "cancel" }], "signed-out", ["listen", "stop"]],
    ["starting again while waiting replaces the attempt", [start, start], "waiting", ["listen", "stop", "listen"]],
    ["a late result from a cancelled attempt is ignored", [start, { type: "cancel" }, start, { type: "approved", attempt: 1, token: "t", user }], "waiting", ["listen", "stop", "listen"]],
    ["a late failure after signing in is ignored", [start, { type: "approved", attempt: 1, token: "t", user }, { type: "failed", attempt: 1, error: "x" }], "signed-in", ["listen", "stop", "save"]],
    ["starting while signed in does nothing", [start, { type: "approved", attempt: 1, token: "t", user }, start], "signed-in", ["listen", "stop", "save"]],
  ])("%s", (_n, events, status, effects) => {
    const r = run(events);
    expect(r.state.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });

  it("signing out revokes and clears; a session the service ended only clears", () => {
    const inn: AccountState = { status: "signed-in", attempt: 1, server: S, token: "t", user };
    expect(run([{ type: "sign-out" }], inn).effects).toEqual(["revoke", "clear"]);
    const ended = run([{ type: "ended" }], inn);
    expect(ended.effects).toEqual(["clear"]);
    expect(ended.state).toMatchObject({ status: "signed-out", error: expect.stringMatching(/ended/) });
  });

  it("a new token after a security change replaces the one the request carried, and only that one", () => {
    const inn: AccountState = { status: "signed-in", attempt: 1, server: S, token: "t", user };
    const r = run([{ type: "rotated", from: "t", token: "t2" }], inn);
    expect(r.state).toMatchObject({ status: "signed-in", token: "t2" });
    expect(r.effects).toEqual(["save"]);
    expect(transition(r.state, { type: "rotated", from: "t", token: "t3" }).state).toBe(r.state);
    const out: AccountState = { status: "signed-out", attempt: 1, server: S, error: null };
    expect(transition(out, { type: "rotated", from: "t", token: "t2" }).state).toBe(out);
  });

  it("the window never sees the token", () => {
    expect(JSON.stringify(viewOf({ status: "signed-in", attempt: 1, server: S, token: "secret-token", user }))).not.toMatch(/secret/);
  });
});

describe("the browser round trip", () => {
  it("opens the service's /link page with the port, state, challenge and name", () => {
    const u = new URL(linkPageUrl(S, { port: 51234, state: "st", challenge: "ch", name: "Mac & co" }));
    expect(u.origin + u.pathname).toBe(`${S}/link`);
    expect(Object.fromEntries(u.searchParams)).toEqual({ port: "51234", state: "st", challenge: "ch", name: "Mac & co" });
  });

  it.each<[string, string, ReturnType<typeof readCallback>]>([
    ["the code", "/callback?code=abc&state=st", { code: "abc" }],
    ["a refusal", "/callback?error=denied&state=st", { error: "Signing in was turned down in the browser." }],
    ["neither", "/callback?state=st", { error: "The browser came back without signing in." }],
    ["a wrong state", "/callback?code=abc&state=other", null],
    ["no state", "/callback?code=abc", null],
    ["another path", "/favicon.ico", null],
  ])("reads %s", (_n, path, want) => {
    expect(readCallback(new URL(path, "http://127.0.0.1:51234"), "st")).toEqual(want);
  });
});

describe("service addresses", () => {
  it.each([
    ["https://neuralgtr.example/", "https://neuralgtr.example"],
    ["https://neuralgtr.example/some/path", "https://neuralgtr.example"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["http://127.0.0.1:3000", "http://127.0.0.1:3000"],
    ["http://neuralgtr.example", null],
    ["http://192.168.1.5:3000", null],
    ["https://user:pw@neuralgtr.example", null],
    ["file:///etc/passwd", null],
    ["not a url", null],
  ])("%s -> %s", (raw, want) => {
    expect(accountOrigin(raw)).toBe(want);
  });
});

describe("requests sent to the service once signed in", () => {
  it.each([
    ["GET", "/api/auth/session", true],
    ["POST", "/api/auth/session", false],
    ["GET", "/api/sync", true],
    ["POST", "/api/sync", true],
    ["GET", "/api/schedules", true],
    ["POST", "/api/schedules/abc/run", true],
    ["POST", "/api/schedules/tick", false],
    ["POST", "/api/shared", true],
    ["GET", "/api/shared/abc/events", true],
    ["DELETE", "/api/shared/abc/members/u2", true],
    ["POST", "/api/reports", true],
    ["GET", "/api/share/token123", false],
    ["GET", "/api/account", true],
    ["POST", "/api/account/password", true],
    ["DELETE", "/api/account/sessions/s1", true],
    ["GET", "/api/account/passkeys", true],
    ["POST", "/api/account/passkeys", false],
    ["DELETE", "/api/account/passkeys/p1", true],
    ["POST", "/api/chat", false],
    ["GET", "/api/models", false],
    ["POST", "/api/auth/logout", false],
    ["GET", "/api/admin/users", false],
  ])("%s %s -> %s", (method, path, want) => {
    expect(forwardsToAccount(method, path)).toBe(want);
  });

  it("names the app in its user agent", () => {
    expect(desktopUserAgent("0.1.0", "darwin")).toBe("NeuralGTR-Desktop/0.1.0 (Macintosh; Mac OS X)");
  });

  it.each<[string, string[], string | null]>([
    ["a rotated session over http", ["ngtr_session=new%2Btoken; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000"], "new+token"],
    ["the old plain name cleared, the new prefixed one set", ["ngtr_session=; Path=/; Max-Age=0; Secure", "__Host-ngtr_session=t2; Path=/; Max-Age=7776000; Secure"], "t2"],
    ["the session cleared", ["__Host-ngtr_session=; Path=/; HttpOnly; Max-Age=0; Secure"], ""],
    ["another cookie only", ["ngtr_passkey=abc; Path=/; Max-Age=300"], null],
    ["no cookies", [], null],
  ])("reads the session from Set-Cookie: %s", (_n, lines, want) => {
    expect(sessionFromSetCookie(lines)).toBe(want);
  });
});
