import { beforeEach, describe, expect, it } from "vitest";

import { POST as approvePost, GET as approveGet } from "@/app/api/auth/device/approve/route";
import { POST as startPost } from "@/app/api/auth/device/route";
import { POST as tokenPost } from "@/app/api/auth/device/token/route";
import { GET as sessionGet } from "@/app/api/auth/session/route";

import { resetDatabaseForTests, run } from "./db";
import { resetRateLimitsForTests } from "./http";
import { cleanUserCode } from "./device-links";
import { createUser, signIn } from "./store";

const browser = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36" };
const APP_UA = "NeuralGTR-Desktop/0.1.0 (Macintosh; Mac OS X)";
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
  delete process.env.NEURALGTR_SURFACE;
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** The app's side: no Origin, its own user agent, no cookies (desktop/src/account.ts). */
const app = (path: string, body: unknown) => post(path, body, { "user-agent": APP_UA });

async function signedIn(email: string) {
  await createUser({ email, password: PW }, browser);
  const s = await signIn(email, PW, browser);
  if (s.kind !== "session") throw new Error("expected a session");
  return { cookie: `ngtr_session=${s.token}` };
}

async function start() {
  const res = await startPost(app("/api/auth/device", { name: "NeuralGTR Desktop on macOS" }));
  expect(res.status).toBe(200);
  return (await res.json()) as { deviceCode: string; userCode: string; interval: number };
}

const poll = async (deviceCode: string) => tokenPost(app("/api/auth/device/token", { deviceCode }));

describe("desktop sign-in links", () => {
  it("an approved link becomes a session for the app, once", async () => {
    const me = await signedIn("a@example.com");
    const link = await start();
    expect((await (await poll(link.deviceCode)).json()).status).toBe("pending");

    const looked = await approveGet(new Request(`http://localhost/api/auth/device/approve?code=${link.userCode.toLowerCase()}`, { headers: me }));
    expect(await looked.json()).toMatchObject({ code: link.userCode, name: "NeuralGTR Desktop on macOS" });
    expect((await approvePost(post("/api/auth/device/approve", { code: link.userCode, approve: true }, me))).status).toBe(200);

    const got = (await (await poll(link.deviceCode)).json()) as { status: string; token: string; user: { email: string } };
    expect(got).toMatchObject({ status: "approved", user: { email: "a@example.com" } });
    // The token is a normal session cookie for the app.
    const s = await sessionGet(new Request("http://localhost/api/auth/session", { headers: { cookie: `ngtr_session=${got.token}` } }));
    expect((await s.json()).user.email).toBe("a@example.com");
    // Used once.
    expect((await poll(link.deviceCode)).status).toBe(410);
  });

  it("refusals", async () => {
    const me = await signedIn("a@example.com");
    const link = await start();
    // Approving needs a signed-in browser, and a same-site request.
    expect((await approvePost(post("/api/auth/device/approve", { code: link.userCode, approve: true }))).status).toBe(401);
    expect((await approvePost(post("/api/auth/device/approve", { code: link.userCode, approve: true }, { ...me, origin: "https://evil.example" }))).status).toBe(403);
    // A wrong code, or a made-up device code, gets nothing.
    expect((await approvePost(post("/api/auth/device/approve", { code: "BBBB-BBBB", approve: true }, me))).status).toBe(404);
    expect((await poll("not-a-real-code")).status).toBe(410);
    // Turned down: the app hears it, and the link is gone.
    await approvePost(post("/api/auth/device/approve", { code: link.userCode, approve: false }, me));
    expect((await (await poll(link.deviceCode)).json()).status).toBe("denied");
    expect((await poll(link.deviceCode)).status).toBe(410);
    // A link can't be approved twice (two tabs).
    const second = await start();
    await approvePost(post("/api/auth/device/approve", { code: second.userCode, approve: true }, me));
    expect((await approvePost(post("/api/auth/device/approve", { code: second.userCode, approve: true }, me))).status).toBe(404);
  });

  it("an expired link can't be approved or used", async () => {
    const me = await signedIn("a@example.com");
    const link = await start();
    await run("UPDATE device_links SET expires_at = ?", Date.now() - 1);
    expect((await approvePost(post("/api/auth/device/approve", { code: link.userCode, approve: true }, me))).status).toBe(404);
    expect((await poll(link.deviceCode)).status).toBe(410);
  });

  it("a suspended account's approval doesn't sign the app in", async () => {
    const me = await signedIn("a@example.com");
    const link = await start();
    await approvePost(post("/api/auth/device/approve", { code: link.userCode, approve: true }, me));
    await run("UPDATE users SET status = 'suspended'");
    expect((await poll(link.deviceCode)).status).toBe(403);
  });

  it("404 when accounts are off (the desktop app's own server)", async () => {
    process.env.NEURALGTR_ACCOUNTS = "off";
    expect((await startPost(app("/api/auth/device", {}))).status).toBe(404);
  });

  it.each([
    ["bcdf-ghjk", "BCDF-GHJK"],
    ["BCDF GHJK", "BCDF-GHJK"],
    ["BCDFGHJK", "BCDF-GHJK"],
    ["ABCD-EFGH", null],
    ["BCDF-GHJ", null],
    [42, null],
  ])("code %s reads as %s", (raw, want) => {
    expect(cleanUserCode(raw)).toBe(want);
  });
});
