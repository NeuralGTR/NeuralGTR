import { describe, expect, it } from "vitest";

import { accountRoute, featureOffMessage, readFeatures, savedFeatures } from "@/lib/accounts/features";
import {
  accountOrigin,
  desktopUserAgent,
  linkPageUrl,
  readCallback,
  sessionFromSetCookie,
  startAccount,
  transition,
  viewOf,
  type AccountEvent,
  type AccountState,
} from "./account-rules";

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
  // [typed, from a run from source, in the installed app]. The dev server is for runs from source only: they share the
  // data folder with the installed app, whose saved sign-in to it would send every account request there.
  it.each([
    ["https://neuralgtr.example/", "https://neuralgtr.example", "https://neuralgtr.example"],
    ["https://neuralgtr.example/some/path", "https://neuralgtr.example", "https://neuralgtr.example"],
    ["https://localhost:3000", "https://localhost:3000", "https://localhost:3000"],
    ["http://localhost:3000", "http://localhost:3000", null],
    ["http://127.0.0.1:3000", "http://127.0.0.1:3000", null],
    ["http://neuralgtr.example", null, null],
    ["http://192.168.1.5:3000", null, null],
    ["https://user:pw@neuralgtr.example", null, null],
    ["file:///etc/passwd", null, null],
    ["not a url", null, null],
  ])("%s -> %s from source, %s installed", (raw, fromSource, installed) => {
    expect(accountOrigin(raw, { local: true })).toBe(fromSource);
    expect(accountOrigin(raw, { local: false })).toBe(installed);
  });
});

describe("requests sent to the service once signed in", () => {
  // Which switch in Settings → Your data a request belongs to; "account" ones always go, null ones stay on this computer.
  it.each([
    ["GET", "/api/auth/session", "account"],
    ["POST", "/api/auth/session", null],
    ["GET", "/api/sync", "sync"],
    ["POST", "/api/sync", "sync"],
    ["GET", "/api/sync/events", "sync"],
    ["POST", "/api/sync/events", null],
    ["GET", "/api/schedules", "schedules"],
    ["POST", "/api/schedules/abc/run", "schedules"],
    ["POST", "/api/schedules/tick", null],
    ["POST", "/api/shared", "sharing"],
    ["GET", "/api/shared/abc/events", "sharing"],
    ["DELETE", "/api/shared/abc/members/u2", "sharing"],
    ["POST", "/api/shared-sessions", "sharing"],
    ["GET", "/api/shared-sessions", "sharing"],
    ["DELETE", "/api/shared-sessions/cs_1", "sharing"],
    ["POST", "/api/reports", "sharing"],
    ["GET", "/api/share/token123", null],
    ["GET", "/api/providers", "providers"],
    ["POST", "/api/providers", "providers"],
    ["DELETE", "/api/providers", "providers"],
    ["GET", "/api/providers/search", "providers"],
    ["PUT", "/api/providers/search", "providers"],
    ["DELETE", "/api/providers/search", "providers"],
    ["GET", "/api/shared-projects", "sharing"],
    ["POST", "/api/shared-projects", "sharing"],
    ["GET", "/api/model-shares", "providers"],
    ["POST", "/api/model-shares/join", "providers"],
    ["DELETE", "/api/model-shares/members", "providers"],
    // A key typed for this device is tested here, never sent to the service; the page never calls the relay itself.
    ["POST", "/api/providers/test", null],
    ["POST", "/api/providers/relay", null],
    ["GET", "/api/account", "account"],
    ["POST", "/api/account/password", "account"],
    ["DELETE", "/api/account/sessions/s1", "account"],
    ["GET", "/api/account/passkeys", "account"],
    ["POST", "/api/account/passkeys", null],
    ["DELETE", "/api/account/passkeys/p1", "account"],
    ["POST", "/api/chat", null],
    ["GET", "/api/models", null],
    ["POST", "/api/auth/logout", null],
    ["GET", "/api/admin/users", null],
    // The account's browser-link key is the main process's own request (account.ts browserLinkKey), never the page's.
    ["GET", "/api/browser-link", null],
    // The account's connectors carry sign-ins: only the main process reads and writes them (code/mcp-host.ts).
    ["GET", "/api/connectors", null],
    ["PUT", "/api/connectors", null],
    ["DELETE", "/api/connectors", null],
  ])("%s %s -> %s", (method, path, want) => {
    expect(accountRoute(method, path)).toBe(want);
  });

  it.each<[string, unknown, string[]]>([
    ["nothing saved: all on", null, []],
    ["a saved choice", { off: ["sync", "providers"] }, ["providers", "sync"]],
    ["unknown names are ignored", { off: ["telemetry", "sharing"] }, ["sharing"]],
    ["a broken file: all on", { off: "sync" }, []],
  ])("reads the switches: %s", (_n, saved, off) => {
    const f = readFeatures(saved);
    expect(savedFeatures(f).off).toEqual(off);
    expect(readFeatures(savedFeatures(f))).toEqual(f);
  });

  it("says which switch to turn back on", () => {
    expect(featureOffMessage("providers", "app")).toBe("Your account's providers are turned off for this app in Settings → Your data.");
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
