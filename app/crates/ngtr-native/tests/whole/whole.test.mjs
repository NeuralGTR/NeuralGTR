// The whole app as a person uses it, without a screen: its window, its real host, and a made-up provider that also fails.
// Needs `examples/whole.rs`, the host and the web app built (docs/product/desktop-core.md#the-whole-app-without-a-screen).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";

import { startApp } from "./app.mjs";
import { startProvider } from "./provider.mjs";

let app, provider, project;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** The last word is drawn before the reply's end has come; until then a message would only wait in line. */
const send = async (words) => {
  await app.step(`fill #message = ${words}`);
  await app.press("#send");
};
/**
 * A question takes no yes in its first moment, so that a press meant for something else isn't one. That moment passes on the
 * app's clock, which goes slower than the real one here when the computer is slow: wait on that one.
 */
const allow = async (button) => {
  await app.until(button);
  await app.step("wait 1.2");
  await app.step(`click ${button}`);
};

before(async () => {
  provider = await startProvider();
  app = startApp();
  project = path.join(app.home, "shop");
  fs.mkdirSync(project);
  execFileSync("git", ["init", "-q", project]);
  fs.writeFileSync(path.join(project, "a.txt"), "one\n");
  await app.step("/live");
});
after(() => {
  app?.child.kill();
  provider?.stop();
});

test("a provider of the user's own is added on the first start, and its model chosen", async () => {
  for (const button of ["#setup-on", "#setup-without", "#setup-on", "#route-key", "#settings.models.tabs.providers", "#add-custom"]) await app.press(button);
  await app.until("#provider-form");
  await app.do(`fill #provider-name = Made up\nfill #provider-address = ${provider.url}\nclick #provider-save`);
  await app.gone("#provider-form");
  await app.step("click #close-settings");
  await app.press("#model");
  const look = await app.sees(/#pick-\S*made-up-1/);
  await app.step(`click ${/#pick-\S*made-up-1/.exec(look)[0]}`);
});

test("a chat streams, and says so when a reply breaks off", async () => {
  await send("say 40 held");
  await app.sees("word40");
  // Until its end comes, a message can only wait in line.
  await app.step("fill #message = half");
  await app.until("#queue");
  provider.finish();
  await send("half");
  await app.sees('button "Continue"');
});

test("Code edits a file once the user says yes, and not before", async () => {
  await app.do("click #to-code");
  await app.press("#open-folder");
  await app.press("#pick-folder");
  await app.pick(project);
  await app.press("#folders-save");
  await app.press('button "New session in shop"');
  await app.until("#message");
  await send('tool write_file {"path":"b.txt","content":"two"}');
  await app.sees("#allow");
  assert.equal(fs.existsSync(path.join(project, "b.txt")), false);
  await allow("#allow");
  await app.sees("word12");
  assert.equal(fs.readFileSync(path.join(project, "b.txt"), "utf8").trim(), "two");
});

test("the host is killed in the middle of a reply: the app gets another one, which goes on with the turn", async (t) => {
  // Two minutes of words: by itself this reply doesn't end while the test runs.
  await send("say 2000 slowly");
  await app.sees("word20 ");
  // Where the time goes, as a slow machine isn't one to look at by hand.
  let since = performance.now();
  const took = (what) => {
    t.diagnostic(`${what}: ${Math.round(performance.now() - since)} ms`);
    since = performance.now();
  };
  // The app's own command names it too.
  const running = () => app.processes().find((p) => p.pid !== app.child.pid && p.command.includes("app-host.js"));
  const host = running();
  took("its processes listed");
  const before = provider.asked.length;
  process.kill(host.pid, "SIGKILL");
  await wait(1000);
  await app.step("/live");
  took("another host answers");
  assert.notEqual(running()?.pid, host.pid);
  took("its processes listed");
  // It goes on with the turn by itself, and asks the model with the message that the user sent (docs/product/code.md#after-a-crash).
  await app.sees("so NeuralGTR Code continued it");
  took("the turn goes on");
  for (const end = Date.now() + 20_000; provider.asked.length === before && Date.now() < end; ) await wait(50);
  assert.equal(provider.asked[before]?.last, "say 2000 slowly");
  assert.match(await app.look(), /say 2000 slowly/);
  // Until the user stops it.
  await app.press("#stop");
  await app.gone("#stop");
  took("stopped");
  await send("say 7");
  await app.sees(/word7"/);
  took("the next reply");
  const logs = path.join(app.data, "logs");
  for (const f of fs.readdirSync(logs)) for (const [line] of fs.readFileSync(path.join(logs, f), "utf8").matchAll(/.*Start: .*/g)) t.diagnostic(line);
});

test("closed and started again it has the chat and the session, and quitting leaves nothing running", async () => {
  await app.step("/again");
  await app.step("/live");
  // It opens on the chats, with the first one's title from the provider.
  await app.sees('list-item "Made-up words"');
  await app.press("#to-code");
  await app.sees("tool write_file");
  const { left } = await app.quit();
  assert.deepEqual(left.map((p) => p.command), []);
});

for (const [keychain, how] of [["late", "answers late"], ["no", "is refused"]]) {
  test(`a keychain that ${how}: the window says what it waits for, never shows Code, and starts`, async () => {
    const asked = startApp({ env: { NGTR_KEYCHAIN: keychain } });
    try {
      await asked.step("/asked");
      // By the app's clock, which goes slower than the real one on a busy machine.
      await asked.step("wait 1");
      assert.doesNotMatch(await asked.look(), /asking about its keychain/);
      await asked.step("wait 1");
      const look = await asked.look();
      assert.match(look, /If you say no, it starts anyway/);
      assert.doesNotMatch(look, /What do you want to build|#open-folder/);
      await asked.step("/answer");
      await asked.until("#message");
      assert.doesNotMatch(await asked.look(), /asking about its keychain/);
      await asked.quit();
    } finally {
      asked.child.kill();
    }
  });
}
