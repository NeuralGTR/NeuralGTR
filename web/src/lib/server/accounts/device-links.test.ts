import { createHash, randomBytes } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { POST as approvePost } from "@/app/api/auth/device/approve/route";
import { POST as tokenPost } from "@/app/api/auth/device/token/route";
import { GET as sessionGet } from "@/app/api/auth/session/route";

import { resetDatabaseForTests, run } from "./db";
import { resetRateLimitsForTests } from "./http";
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

async function signedIn(email: string) {
  await createUser({ email, password: PW }, browser);
  const s = await signIn(email, PW, browser);
  if (s.kind !== "session") throw new Error("expected a session");
  return { cookie: `ngtr_session=${s.token}` };
}

/** What desktop/src/account.ts makes for one sign-in: a verifier it keeps, and the link's query. */
function appLink() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, link: { port: 51234, state: randomBytes(16).toString("base64url"), challenge, name: "Cemal's MacBook" } };
}

const approve = (link: object, headers: Record<string, string>, yes = true) => approvePost(post("/api/auth/device/approve", { ...link, approve: yes }, headers));

async function codeFrom(res: Response) {
  expect(res.status).toBe(200);
  const url = new URL(((await res.json()) as { redirect: string }).redirect);
  return url;
}

const redeem = (code: string | null, verifier: string) => tokenPost(post("/api/auth/device/token", { code, verifier }, { "user-agent": APP_UA }));

describe("desktop sign-in", () => {
  it("approving sends the browser to the app on this computer, and the code becomes a session once", async () => {
    const me = await signedIn("a@example.com");
    const { verifier, link } = appLink();
    const back = await codeFrom(await approve(link, me));
    expect(back.origin).toBe("http://127.0.0.1:51234");
    expect(back.pathname).toBe("/callback");
    expect(back.searchParams.get("state")).toBe(link.state);

    const res = await redeem(back.searchParams.get("code"), verifier);
    const got = (await res.json()) as { token: string; user: { email: string } };
    expect(got.user.email).toBe("a@example.com");
    const s = await sessionGet(new Request("http://localhost/api/auth/session", { headers: { cookie: `ngtr_session=${got.token}` } }));
    expect((await s.json()).user.email).toBe("a@example.com");
    expect((await redeem(back.searchParams.get("code"), verifier)).status).toBe(410);
  });

  it("turning it down tells the app, and stores nothing", async () => {
    const me = await signedIn("a@example.com");
    const { link } = appLink();
    const back = await codeFrom(await approve(link, me, false));
    expect(back.searchParams.get("error")).toBe("denied");
    expect(back.searchParams.get("code")).toBeNull();
  });

  it("a code is useless without the app's verifier, and can't be retried", async () => {
    const me = await signedIn("a@example.com");
    const { verifier, link } = appLink();
    const code = (await codeFrom(await approve(link, me))).searchParams.get("code");
    expect((await redeem(code, randomBytes(32).toString("base64url"))).status).toBe(410);
    expect((await redeem(code, verifier)).status).toBe(410);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a port below 1024", { port: 80 }],
    ["a port that isn't a number", { port: "evil.example" }],
    ["a short state", { state: "abc" }],
    ["a challenge that isn't S256", { challenge: "plain-verifier" }],
  ])("refuses %s", async (_n, change) => {
    const me = await signedIn("a@example.com");
    expect((await approve({ ...appLink().link, ...change }, me)).status).toBe(400);
  });

  it("approving needs a signed-in, same-site browser", async () => {
    const me = await signedIn("a@example.com");
    const { link } = appLink();
    expect((await approve(link, {})).status).toBe(401);
    expect((await approve(link, { ...me, origin: "https://evil.example" })).status).toBe(403);
  });

  it("an expired code, or a suspended account, gets no session", async () => {
    const me = await signedIn("a@example.com");
    const a = appLink();
    const codeA = (await codeFrom(await approve(a.link, me))).searchParams.get("code");
    await run("UPDATE device_links SET expires_at = ?", Date.now() - 1);
    expect((await redeem(codeA, a.verifier)).status).toBe(410);

    const b = appLink();
    const codeB = (await codeFrom(await approve(b.link, me))).searchParams.get("code");
    await run("UPDATE users SET status = 'suspended'");
    expect((await redeem(codeB, b.verifier)).status).toBe(403);
  });

  it("404 when accounts are off (the desktop app's own server)", async () => {
    process.env.NEURALGTR_ACCOUNTS = "off";
    expect((await redeem("x", "y".repeat(43))).status).toBe(404);
  });
});
