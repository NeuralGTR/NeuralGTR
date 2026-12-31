// Signing in from the setup, as a person does it: the whole app without a screen, the real account service on this computer with
// its data in memory, and an account made up for it. The person's part in their browser is done with the requests that /link sends.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { startApp } from "./app.mjs";

// The one service that an app from source offers by itself (desktop/src/account.ts).
const service = "http://localhost:3000";
const root = path.resolve(import.meta.dirname, "../../../../..");
let app, server, cookie, said = "";

const post = async (where, body) => {
  const res = await fetch(service + where, { method: "POST", headers: { "content-type": "application/json", origin: service, ...(cookie && { cookie }) }, body: JSON.stringify(body) });
  assert.ok(res.ok, `${where}: ${res.status} ${await res.clone().text()}`);
  return res;
};
/** What the person answers on the page that the app opened, and what their browser shows then. */
const answers = async (approve) => {
  // The window says that it waits for the browser. Before that it may still have the button that starts it.
  await app.until("#reopen");
  const page = /http:\/\/localhost:3000\/link\?[^"\\]+/g;
  let link;
  for (const end = Date.now() + 20_000; !link; await new Promise((r) => setTimeout(r, 100))) {
    link = (await app.step("/links")).match(page)?.at(-1);
    if (link === answers.last) link = undefined;
    assert.ok(Date.now() < end, "no page was opened");
  }
  answers.last = link;
  assert.equal((await fetch(link, { headers: { cookie } })).status, 200);
  const { port, state, challenge, name } = Object.fromEntries(new URL(link).searchParams);
  const { redirect } = await (await post("/api/auth/device/approve", { port, state, challenge, name, approve })).json();
  assert.equal(new URL(redirect).host, `127.0.0.1:${port}`);
  const shown = await (await fetch(redirect)).text();
  await app.gone("#reopen");
  return shown;
};

before(async () => {
  await new Promise((free, taken) => {
    const s = net.createServer().once("error", () => taken(new Error("Port 3000 is taken, perhaps by `npm run dev`: stop that first."))).listen(3000, () => s.close(free));
  });
  server = spawn(process.execPath, [path.join(root, "desktop/build/web/server.js")], {
    cwd: os.tmpdir(),
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "production", PORT: "3000", NEURALGTR_DB: "memory://" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const from of [server.stdout, server.stderr]) from.on("data", (d) => (said += d));
  for (const end = Date.now() + 30_000; !(await fetch(service).catch(() => null)); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, said);
  const made = await post("/api/auth/signup", { email: "somebody@example.com", name: "Robin Trial", password: "only-for-this-test-47", acceptTerms: true });
  cookie = made.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  app = startApp();
  await app.step("/live");
});
after(() => {
  app?.child.kill();
  server?.kill();
});

test("a no in the browser leaves the setup where it was, and a yes signs in", async () => {
  await app.press("#setup-on");
  await app.press("#setup-sign-in");
  assert.match(await answers(false), /Not signed in/);
  // The dialog says so, and offers to try again.
  await app.press("#sign-in-go");
  assert.match(await answers(true), /You're signed in/);
  await app.gone("#setup-sign-in");
});

test("the account is there after a restart, and signing in isn't asked again", async () => {
  await app.press("#setup-on");
  await app.until("#setup-page-Switches");
  await app.press("#setup-on");
  await app.press("#route-key");
  await app.press("#close-settings");
  await app.step("/again");
  await app.step("/live");
  const look = await app.sees(/button "Robin Trial" \S+ #account/);
  assert.doesNotMatch(look, /#setup-/);
});
