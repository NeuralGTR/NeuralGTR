import { describe, expect, it } from "vitest";

import { accountOrigin, desktopUserAgent, forwardsToAccount, startAccount, transition, viewOf, type AccountEvent, type AccountState } from "./account-rules";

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
const linked: AccountEvent = { type: "linked", attempt: 1, userCode: "BCDF-GHJK", deviceCode: "dev", expiresAt: 1 };

describe("desktop sign-in lifecycle", () => {
  it.each<[string, AccountEvent[], AccountState["status"], string[]]>([
    ["the whole way", [{ type: "start", server: S }, linked, { type: "pending", attempt: 1 }, { type: "approved", attempt: 1, token: "t", user }, { type: "confirm" }], "signed-in", ["request-link", "open-browser", "poll", "poll", "save"]],
    ["turned down in the browser", [{ type: "start", server: S }, linked, { type: "failed", attempt: 1, error: "Not allowed" }], "signed-out", ["request-link", "open-browser", "poll"]],
    ["cancelled at the last question ends the session it got", [{ type: "start", server: S }, linked, { type: "approved", attempt: 1, token: "t", user }, { type: "cancel" }], "signed-out", ["request-link", "open-browser", "poll", "revoke"]],
    ["cancelled while waiting", [{ type: "start", server: S }, linked, { type: "cancel" }], "signed-out", ["request-link", "open-browser", "poll"]],
    ["a stale poll after cancelling and starting again is ignored", [{ type: "start", server: S }, linked, { type: "cancel" }, { type: "start", server: S }, { type: "approved", attempt: 1, token: "t", user }], "starting", ["request-link", "open-browser", "poll", "request-link"]],
    ["a second start while one runs does nothing", [{ type: "start", server: S }, { type: "start", server: S }], "starting", ["request-link"]],
  ])("%s", (_n, events, status, effects) => {
    const r = run(events);
    expect(r.state.status).toBe(status);
    expect(r.effects).toEqual(effects);
  });

  it("signing out revokes and clears; a session the service ended only clears", () => {
    const inn: AccountState = { status: "signed-in", server: S, token: "t", user };
    expect(run([{ type: "sign-out" }], inn).effects).toEqual(["revoke", "clear"]);
    const ended = run([{ type: "ended" }], inn);
    expect(ended.effects).toEqual(["clear"]);
    expect(ended.state).toMatchObject({ status: "signed-out", error: expect.stringMatching(/ended/) });
  });

  it("the browser opens on the service's /link page with the code", () => {
    const r = transition({ status: "starting", attempt: 1, server: S }, linked);
    expect(r.effects[0]).toEqual({ type: "open-browser", url: `${S}/link?code=BCDF-GHJK` });
  });

  it("the window never sees the token or the device code", () => {
    for (const s of [
      { status: "waiting", attempt: 1, server: S, userCode: "BCDF-GHJK", deviceCode: "secret-dev", expiresAt: 1 },
      { status: "confirm", attempt: 1, server: S, token: "secret-token", user },
      { status: "signed-in", server: S, token: "secret-token", user },
    ] satisfies AccountState[]) {
      expect(JSON.stringify(viewOf(s))).not.toMatch(/secret/);
    }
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
    ["POST", "/api/chat", false],
    ["GET", "/api/models", false],
    ["POST", "/api/account/password", false],
    ["DELETE", "/api/account", false],
    ["POST", "/api/auth/logout", false],
    ["GET", "/api/admin/users", false],
  ])("%s %s -> %s", (method, path, want) => {
    expect(forwardsToAccount(method, path)).toBe(want);
  });

  it("names the app in its user agent", () => {
    expect(desktopUserAgent("0.1.0", "darwin")).toBe("NeuralGTR-Desktop/0.1.0 (Macintosh; Mac OS X)");
  });
});
