import { randomBytes } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { DELETE, GET, PUT } from "@/app/api/account/computers/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";

import { MAX_COMPUTERS, ONLINE_MS } from "./computers";
import { all, resetDatabaseForTests, run } from "./db";
import { resetRateLimitsForTests } from "./http";
import { createUser, signIn } from "./store";

const client = { ip: "127.0.0.1", userAgent: "NeuralGTR-Desktop/0.1.0 (Macintosh; Mac OS X)" };
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
});

async function signedIn(email: string, create = true) {
  if (create) await createUser({ email, password: PW }, client);
  const s = await signIn(email, PW, client);
  if (s.kind !== "session") throw new Error("expected a session");
  return `ngtr_session=${s.token}`;
}

const b64u = (n: number) => randomBytes(n).toString("base64url");
/** What desktop/src/code/agent-host.ts sends for its pairing offer. */
const computer = (o: Record<string, unknown> = {}) => ({ id: b64u(16), name: "Studio Mac", platform: "darwin", room: b64u(16), key: b64u(65), ...o });
const req = (method: string, cookie: string, body?: unknown, query = "") =>
  new Request(`http://localhost/api/account/computers${query}`, {
    method,
    headers: { cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const list = async (cookie: string) =>
  ((await (await GET(req("GET", cookie))).json()) as { computers: { id: string; name: string; room: string; key: string; online: boolean; models: boolean }[] }).computers;

describe("/api/account/computers", () => {
  it("lists a computer for the same account only, encrypted at rest", async () => {
    const app = await signedIn("a@example.com");
    const c = computer();
    expect((await PUT(req("PUT", app, c))).status).toBe(200);
    const browser = await signedIn("a@example.com", false);
    expect(await list(browser)).toEqual([expect.objectContaining({ id: c.id, name: "Studio Mac", room: c.room, key: c.key })]);
    expect(await list(await signedIn("b@example.com"))).toEqual([]);
    const [row] = await all<{ data: string }>("SELECT data FROM computers");
    expect(row.data).not.toContain(c.room);
  });

  it("is on while the app keeps listing it, and off once it hasn't for a while", async () => {
    const app = await signedIn("a@example.com");
    await PUT(req("PUT", app, computer()));
    expect((await list(app))[0].online).toBe(true);
    await run("UPDATE computers SET updated_at = ?", Date.now() - ONLINE_MS - 1);
    expect((await list(app))[0].online).toBe(false);
  });

  it.each([
    [true, true],
    [undefined, false],
    ["yes", false],
  ])("offers its local models only when it says so (%s)", async (models, want) => {
    const app = await signedIn("a@example.com");
    await PUT(req("PUT", app, computer({ models })));
    expect((await list(app))[0].models).toBe(want);
  });

  it("goes when the app's session ends (signing the app out)", async () => {
    const app = await signedIn("a@example.com");
    await PUT(req("PUT", app, computer()));
    const browser = await signedIn("a@example.com", false);
    await logoutPost(new Request("http://localhost/api/auth/logout", { method: "POST", headers: { cookie: app } }));
    expect(await list(browser)).toEqual([]);
  });

  it("a newer offer replaces the old one, and DELETE removes it", async () => {
    const app = await signedIn("a@example.com");
    const c = computer();
    await PUT(req("PUT", app, c));
    await PUT(req("PUT", app, { ...c, room: b64u(16) }));
    expect(await list(app)).toHaveLength(1);
    await DELETE(req("DELETE", app, undefined, `?id=${c.id}`));
    expect(await list(app)).toEqual([]);
  });

  it.each([
    ["a short id", { id: "x" }],
    ["an unknown platform", { platform: "ios" }],
    ["a bad room", { room: "../x" }],
    ["a bad key", { key: "abc" }],
  ])("refuses %s", async (_n, change) => {
    expect((await PUT(req("PUT", await signedIn("a@example.com"), computer(change)))).status).toBe(400);
  });

  it("needs a session, and caps how many an account lists", async () => {
    expect((await GET(req("GET", ""))).status).toBe(401);
    const app = await signedIn("a@example.com");
    for (let i = 0; i < MAX_COMPUTERS; i++) await PUT(req("PUT", app, computer()));
    expect((await PUT(req("PUT", app, computer()))).status).toBe(409);
  });
});
