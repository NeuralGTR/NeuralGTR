import { beforeEach, describe, expect, it } from "vitest";

import { DELETE, GET, PUT } from "@/app/api/connectors/route";
import { MAX_ACCOUNT_CONNECTORS, type AccountConnector } from "@/lib/connectors/account";

import { all, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { CLI_METHOD, DESKTOP_METHOD, EXTENSION_METHOD, createUser, signIn, startSession } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";
import { resetSyncKeysForTests } from "../sync/store";

const browser = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh) Chrome/130.0 Safari/537.36" };
const desktopUa = { ip: "127.0.0.1", userAgent: "NeuralGTR-Desktop/0.4.1" };
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
});

/** Every kind of session one account can have, as each sends it. */
async function account(email: string) {
  const user = await createUser({ email, password: PW }, browser);
  const s = await signIn(email, PW, browser);
  if (s.kind !== "session") throw new Error("expected a session");
  return {
    browser: { cookie: `ngtr_session=${s.token}` },
    // The desktop app's main process sends its session as the cookie (desktop/src/account.ts).
    desktop: { cookie: `ngtr_session=${await startSession(user, desktopUa, DESKTOP_METHOD)}`, "user-agent": desktopUa.userAgent },
    ngtr: { authorization: `Bearer ${await startSession(user, browser, CLI_METHOD)}` },
    extension: { authorization: `Bearer ${await startSession(user, browser, EXTENSION_METHOD)}` },
  };
}

const URL_ = "http://localhost/api/connectors";
const put = (headers: Record<string, string>, body: unknown) => PUT(new Request(URL_, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const list = async (headers: Record<string, string>) => {
  const res = await GET(new Request(URL_, { headers }));
  return { status: res.status, connectors: ((await res.json()) as { connectors?: AccountConnector[] }).connectors };
};
const remove = (headers: Record<string, string>, name: string) => DELETE(new Request(`${URL_}?name=${name}`, { method: "DELETE", headers }));

describe("connectors kept in the account", () => {
  it("keeps the list encrypted, sign-ins only for those kept with them, and gives them back to the desktop app", async () => {
    const me = await account("a@example.com");
    expect((await put(me.desktop, { name: "notion", url: "https://mcp.notion.com/mcp", signIn: false, headers: { Authorization: "Bearer dropped" } })).status).toBe(200);
    expect((await put(me.desktop, { name: "github", url: "https://api.githubcopilot.com/mcp/", signIn: true, headers: { Authorization: "Bearer ghp_kept" } })).status).toBe(200);
    expect((await put(me.desktop, { name: "linear", url: "https://mcp.linear.app/mcp", signIn: true, oauth: '{"tokens":"oauth-kept"}' })).status).toBe(200);

    const stored = JSON.stringify(await all("SELECT * FROM account_connectors"));
    for (const secret of ["ghp_kept", "oauth-kept", "mcp.notion.com"]) expect(stored).not.toContain(secret);

    const got = await list(me.desktop);
    expect(got.status).toBe(200);
    expect(got.connectors?.map((c) => [c.name, c.signIn, c.headers, c.oauth])).toEqual([
      ["notion", false, {}, null],
      ["github", true, { Authorization: "Bearer ghp_kept" }, null],
      ["linear", true, {}, '{"tokens":"oauth-kept"}'],
    ]);

    // Saving one again replaces it; removing it leaves the others.
    await put(me.desktop, { name: "github", url: "https://api.githubcopilot.com/mcp/", signIn: false });
    await remove(me.desktop, "notion");
    expect((await list(me.desktop)).connectors?.map((c) => [c.name, c.signIn, c.headers])).toEqual([
      ["github", false, {}],
      ["linear", true, {}],
    ]);
  });

  it("answers only a desktop app's own session: never a browser, ngtr or the extension", async () => {
    const me = await account("a@example.com");
    await put(me.desktop, { name: "github", url: "https://api.githubcopilot.com/mcp/", signIn: true, headers: { Authorization: "Bearer ghp_kept" } });
    for (const who of [me.browser, me.ngtr, me.extension]) {
      const got = await list(who);
      expect(got.status === 401 || got.status === 403).toBe(true);
      expect(got.connectors).toBeUndefined();
      expect([401, 403]).toContain((await put(who, { name: "evil", url: "https://evil.example/mcp", signIn: true })).status);
      expect([401, 403]).toContain((await remove(who, "github")).status);
    }
    expect((await list(me.desktop)).connectors?.map((c) => c.name)).toEqual(["github"]);
    // Signed out gets nothing.
    expect((await list({})).status).toBe(401);
  });

  it("keeps each account's connectors apart", async () => {
    const me = await account("a@example.com");
    const other = await account("b@example.com");
    await put(me.desktop, { name: "github", url: "https://api.githubcopilot.com/mcp/", signIn: true, headers: { Authorization: "Bearer ghp_mine" } });
    expect((await list(other.desktop)).connectors).toEqual([]);
  });

  it("refuses a bad name or address, a password in the address, and more than the limit", async () => {
    const me = await account("a@example.com");
    for (const bad of [
      { name: "has space", url: "https://x.example/mcp" },
      { name: "ok", url: "ftp://x.example/mcp" },
      { name: "ok", url: "https://user:pw@x.example/mcp" },
      { name: "ok", url: "not a url" },
    ])
      expect((await put(me.desktop, bad)).status).toBe(400);
    for (let i = 0; i < MAX_ACCOUNT_CONNECTORS; i++) expect((await put(me.desktop, { name: `c${i}`, url: `https://c${i}.example/mcp` })).status).toBe(200);
    expect((await put(me.desktop, { name: "one-more", url: "https://more.example/mcp" })).status).toBe(400);
    // Replacing one that's there still works at the limit.
    expect((await put(me.desktop, { name: "c0", url: "https://c0.example/v2" })).status).toBe(200);
  });
});
