import { createHash, randomBytes } from "node:crypto";

import { beforeEach, describe, expect, it } from "vitest";

import { POST as approvePost } from "@/app/api/auth/device/approve/route";
import { POST as tokenPost } from "@/app/api/auth/device/token/route";
import { GET as sessionGet } from "@/app/api/auth/session/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as passkeysGet } from "@/app/api/account/passkeys/route";
import { GET as browserLinkGet } from "@/app/api/browser-link/route";

import { resetDatabaseForTests, run } from "./db";
import { resetRateLimitsForTests } from "./http";
import { createUser, signIn } from "./store";

const browser = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36" };
const APP_UA = "NeuralGTR-Desktop/0.1.0 (Macintosh; Mac OS X)";
const PW = "correct horse battery";
const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";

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

  it.each<[string, Record<string, unknown>]>([
    ["an id that isn't Chrome's", { extension: "evil.example" }],
    ["both a port and an extension", { extension: EXT_ID, port: 51234 }],
  ])("refuses an extension link with %s", async (_n, change) => {
    const me = await signedIn("a@example.com");
    const { port, ...link } = appLink().link;
    expect(port).toBeTruthy();
    expect((await approve({ ...link, ...change }, me)).status).toBe(400);
  });

  it("an extension link sends the code to Chrome's address for that extension, from its own origin", async () => {
    const me = await signedIn("a@example.com");
    const { verifier, link } = appLink();
    const { port, ...rest } = link;
    expect(port).toBeTruthy();
    const back = await codeFrom(await approve({ ...rest, extension: EXT_ID, name: "" }, me));
    expect(back.origin).toBe(`https://${EXT_ID}.chromiumapp.org`);
    expect(back.searchParams.get("state")).toBe(link.state);
    // The extension trades the code from its own origin.
    const res = await tokenPost(post("/api/auth/device/token", { code: back.searchParams.get("code"), verifier }, { origin: `chrome-extension://${EXT_ID}` }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { token: string }).token).toBeTruthy();
  });

  it("an extension session works as a bearer token where allowed, never as a cookie, and signs out by itself", async () => {
    const me = await signedIn("a@example.com");
    const { verifier, link } = appLink();
    const { port, ...rest } = link;
    expect(port).toBeTruthy();
    const code = (await codeFrom(await approve({ ...rest, extension: EXT_ID }, me))).searchParams.get("code");
    const { token } = (await (await redeem(code, verifier)).json()) as { token: string };
    const bearer = { authorization: `Bearer ${token}`, origin: `chrome-extension://${EXT_ID}` };
    const who = async (headers: Record<string, string>) => ((await (await sessionGet(new Request("http://localhost/api/auth/session", { headers }))).json()) as { user: { email: string } | null }).user;

    expect((await who(bearer))?.email).toBe("a@example.com");
    // As a cookie it is no one's session.
    expect(await who({ cookie: `ngtr_session=${token}` })).toBeNull();
    // An account route doesn't take it, nor the browser's cookie sent along with it.
    expect((await passkeysGet(new Request("http://localhost/api/account/passkeys", { headers: { ...bearer, ...me } }))).status).toBe(401);
    // A desktop session's token isn't an extension's.
    const d = appLink();
    const dCode = (await codeFrom(await approve(d.link, me))).searchParams.get("code");
    const desktop = ((await (await redeem(dCode, d.verifier)).json()) as { token: string }).token;
    expect(await who({ authorization: `Bearer ${desktop}` })).toBeNull();

    // Signing the extension out ends its token only; the browser stays signed in.
    expect((await logoutPost(post("/api/auth/logout", {}, { ...bearer, ...me }))).status).toBe(200);
    expect(await who(bearer)).toBeNull();
    expect((await who(me))?.email).toBe("a@example.com");
  });

  it("ngtr's session (client=cli) comes back to its loopback port and works only as a bearer token", async () => {
    const me = await signedIn("a@example.com");
    const { verifier, link } = appLink();
    const back = await codeFrom(await approve({ ...link, client: "cli", name: "" }, me));
    expect(back.origin).toBe(`http://127.0.0.1:${link.port}`);
    const { token } = (await (await redeem(back.searchParams.get("code"), verifier)).json()) as { token: string };
    const who = async (headers: Record<string, string>) => ((await (await sessionGet(new Request("http://localhost/api/auth/session", { headers }))).json()) as { user: { email: string } | null }).user;
    expect((await who({ authorization: `Bearer ${token}` }))?.email).toBe("a@example.com");
    expect(await who({ cookie: `ngtr_session=${token}` })).toBeNull();
    expect((await passkeysGet(new Request("http://localhost/api/account/passkeys", { headers: { authorization: `Bearer ${token}` } }))).status).toBe(401);
    // Only ngtr's own client name; never together with an extension.
    for (const bad of [{ ...link, client: "other" }, { state: link.state, challenge: link.challenge, extension: EXT_ID, client: "cli" }])
      expect((await approve(bad, me)).status).toBe(400);
  });

  it("the browser-link key goes to the extension and the desktop app of one account alike, never to a browser's session", async () => {
    const sessionOf = async (me: Record<string, string>, extension: boolean) => {
      const { verifier, link } = appLink();
      const { port, ...rest } = link;
      const code = (await codeFrom(await approve(extension ? { ...rest, extension: EXT_ID } : { port, ...rest }, me))).searchParams.get("code");
      return ((await (await redeem(code, verifier)).json()) as { token: string }).token;
    };
    const keyFor = async (headers: Record<string, string>) => {
      const res = await browserLinkGet(new Request("http://localhost/api/browser-link", { headers }));
      return { status: res.status, key: res.ok ? ((await res.json()) as { key: string }).key : null };
    };
    const me = await signedIn("a@example.com");
    const ext = await keyFor({ authorization: `Bearer ${await sessionOf(me, true)}`, origin: `chrome-extension://${EXT_ID}` });
    const app = await keyFor({ cookie: `ngtr_session=${await sessionOf(me, false)}` });
    expect(ext.status).toBe(200);
    expect(ext.key!.length).toBeGreaterThanOrEqual(32);
    expect(app.key).toBe(ext.key);

    // A browser's own session can't read it (a page on the site could otherwise), nor can no session.
    expect((await keyFor(me)).status).toBe(403);
    expect((await keyFor({})).status).toBe(401);

    // Another account's key is another key.
    const them = await signedIn("b@example.com");
    expect((await keyFor({ cookie: `ngtr_session=${await sessionOf(them, false)}` })).key).not.toBe(ext.key);
  });

  it("the browser's session says whether the account has the extension signed in, and stops once it signs out", async () => {
    const me = await signedIn("a@example.com");
    const info = async (headers: Record<string, string>) => (await (await sessionGet(new Request("http://localhost/api/auth/session", { headers }))).json()) as { extension?: boolean };
    expect((await info(me)).extension).toBe(false);
    // A desktop sign-in isn't the extension.
    const d = appLink();
    await redeem((await codeFrom(await approve(d.link, me))).searchParams.get("code"), d.verifier);
    expect((await info(me)).extension).toBe(false);
    const { verifier, link } = appLink();
    const { port, ...rest } = link;
    expect(port).toBeTruthy();
    const code = (await codeFrom(await approve({ ...rest, extension: EXT_ID }, me))).searchParams.get("code");
    const { token } = (await (await redeem(code, verifier)).json()) as { token: string };
    expect((await info(me)).extension).toBe(true);
    // Another account doesn't see it.
    expect((await info(await signedIn("b@example.com"))).extension).toBe(false);
    await logoutPost(post("/api/auth/logout", {}, { authorization: `Bearer ${token}`, origin: `chrome-extension://${EXT_ID}` }));
    expect((await info(me)).extension).toBe(false);
  });

  it("404 when accounts are off (the desktop app's own server)", async () => {
    process.env.NEURALGTR_ACCOUNTS = "off";
    expect((await redeem("x", "y".repeat(43))).status).toBe(404);
  });
});
