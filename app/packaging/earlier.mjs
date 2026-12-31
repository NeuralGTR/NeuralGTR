// An installed 0.7.0, whose program, data folder and entry in the keychain had other names, updated with what a user has in it (try.mjs earlier): a
// session, a provider's key and the start at login. The update is first broken off halfway, then goes through. Then the first start is ended at
// several moments, and at last both data folders are there (docs/product/desktop-core.md#its-name). It runs on GitHub's machines only, which are
// thrown away afterwards: it deletes no data folder, but puts it aside, and ends only programs that it started.
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { until, wait } from "./app-page.mjs";
import { serve } from "./serve.mjs";
import { ID, OWN, PROGRAM, PROGRAM_BEFORE } from "./stage.mjs";
import { ownKeychain, readyForNext } from "./throwaway.mjs";
import { APP, holds, onlyForGitHub, programs, run, screen, shell, tellLogs, usualData } from "./trial.mjs";
import { HOSTED, atLogin } from "./use.mjs";

const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const BEFORE = "NeuralGTR Native";
/** How screen readers find 0.7.0. */
const THEN = mac ? ID : PROGRAM_BEFORE;
const KEY = "sk-planted-never-to-be-seen";
const RAN = "echo used > used.txt";

/** Each file with its hash. */
function sums(folder) {
  const all = {};
  for (const f of readdirSync(folder, { recursive: true }).sort()) {
    if (lstatSync(path.join(folder, f)).isFile()) all[f] = createHash("sha256").update(readFileSync(path.join(folder, f))).digest("hex");
  }
  return JSON.stringify(all);
}

/** A provider that notes which key it was asked with. */
async function provider() {
  const keys = [];
  const server = http.createServer((req, res) => {
    keys.push(req.headers.authorization);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "made-up-1", object: "model" }] }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { keys, url: `http://127.0.0.1:${server.address().port}/v1`, stop: () => (server.closeAllConnections(), server.close()) };
}

/** `then` and `now`: the program of 0.7.0 and today's. `how`: "update" with the folder of the next version's packages in `by`, or "replace" with the
 * command that installs them. */
export async function fromEarlier([then, now, how, by, next], folder) {
  const [old, data] = [usualData(BEFORE), usualData(OWN)];
  onlyForGitHub([old, data]);
  if (!["update", "replace"].includes(how) || !next) throw new Error("Say both programs, then update or replace, with what and to which version.");
  const { startProvider } = await import("../crates/ngtr-native/tests/whole/provider.mjs");
  const s = screen(folder);
  const [model, shop] = [await startProvider(), await provider()];
  const garden = mkdtempSync(path.join(os.homedir(), "ngtr-garden-"));
  const kept = path.join(folder, "kept");
  const own = programs({ NEURALGTR_API_URLS: model.url.replace(/\/v1$/, "") });
  const begun = Date.now();
  const step = (words) => console.log(`${String(Math.round((Date.now() - begun) / 1000)).padStart(4)} s  ${words}`);
  const versionOf = async (program) => (existsSync(program) ? (await run(program, ["--version"]).catch(() => ({ said: "" }))).said.split(/\s+/).pop() : null);
  const does = async (words) => {
    const [first, ...rest] = shell(words);
    const { code, said } = await run(first, rest, 10, { PATH: process.env.PATH });
    if (code !== 0) throw new Error(`${words} ended with ${code}:\n${said}`);
  };

  /** Closes it as a user does. `child` is null for one that the update started. */
  const closes = async (app, child) => {
    await s.quit(app);
    if (child) return until("The program ends", () => child.exitCode !== null || child.signalCode, () => s.shows(app), 60);
    const runs = async () => (windows ? (await run("tasklist", ["/FI", `IMAGENAME eq ${PROGRAM}.exe`, "/NH"], 1)).said.includes(PROGRAM) : (await run("pgrep", ["-f", `^([^ ]*/)?${PROGRAM}( |$)`], 1)).code === 0);
    await until("No program of it is left", async () => !(await runs()), () => s.shows(app), 60);
  };
  const hasSession = async (app) => {
    await s.tap(app, "Code");
    await s.sees(app, RAN);
    await s.sees(app, "word15");
  };
  /** The provider is asked with the key that is kept, as the field for one stays empty. Its address gets a new end each time: what a provider
   * lists is known for some minutes, and it wouldn't be asked again. */
  let asked = 0;
  const hasKey = async (app) => {
    await s.tap(app, "Settings");
    await s.tap(app, "Models");
    await s.tap(app, "API keys");
    await s.tap(app, "Edit Garage");
    await s.fill(app, "Server address", `${shop.url}/${++asked}`);
    await wait(1000);
    shop.keys.length = 0;
    await s.tap(app, "Test connection");
    await until("The provider is asked", () => shop.keys.length, () => s.shows(app), 30);
    if (shop.keys.some((k) => k !== `Bearer ${KEY}`)) throw new Error("The provider was asked with another key, or none.");
  };
  const wholeAgain = async () => {
    const app = own.start([now]);
    await hasSession(APP);
    await hasKey(APP);
    await closes(APP, app);
  };
  const there = () => [old, data].filter((f) => existsSync(f));
  const onlyNew = () => {
    if (there().join() !== data) throw new Error(`Of the two folders there is ${there().join(" and ") || "none"}.`);
  };
  /** 0.7.0's data in its place again, as it was before the update. What is there of today's goes aside. */
  let aside = 0;
  const backTo070 = () => {
    if (existsSync(data)) renameSync(data, `${data} aside ${process.pid} ${++aside}`);
    cpSync(kept, old, { recursive: true, verbatimSymlinks: true });
  };

  /** Ends whatever puts the next version there while it does. */
  const brokenOff = async () => {
    const beside = path.dirname(mac ? then.replace(/\.app\/.*/, ".app") : then);
    // What is there while it is being written, and not before.
    const half = () => {
      if (how === "replace") return existsSync(path.dirname(now));
      if (windows) return existsSync(path.join(beside, next));
      return readdirSync(beside).some((f) => f.startsWith(".neuralgtr-native-") && (!mac || existsSync(path.join(beside, f, "new"))));
    };
    const child = how === "update" ? own.start([then, "--update"]) : own.start(shell(by));
    for (const end = Date.now() + 240_000; !half(); await wait(5)) if (Date.now() > end) throw new Error("The next version was never being written.");
    if (how === "update" && windows) {
      // 0.7.0 has ended by then. Its installer has this word, and nothing else does.
      const installer = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*/RESTARTAPP=*' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Force -Id $_.ProcessId }";
      await run("powershell.exe", ["-NoProfile", "-Command", installer], 1);
    } else if (how === "replace") {
      await run("sudo", ["kill", "-9", "--", `-${child.pid}`], 1);
      // apt runs dpkg in a session of its own, where it would go on and install the rest.
      if ((await run("sudo", ["pkill", "-9", "-x", "dpkg"], 1)).code !== 0) throw new Error("dpkg wasn't running any more: the update wasn't broken off.");
    }
    await own.stop(child, "SIGKILL");
    await wait(3000);
  };

  const keychain = mac ? ownKeychain() : null;
  let server;
  try {
    const was = await versionOf(then);
    if (was !== "0.7.0") throw new Error(`It is ${was}, not 0.7.0.`);
    let app = own.start([then]);
    await s.tap(THEN, HOSTED);
    await s.sees(THEN, "New chat");
    await closes(THEN, app);
    writeFileSync(path.join(old, "code-projects.json"), JSON.stringify([{ id: "p1", name: "garden", root: garden, network: true, addedAt: 1 }]));
    app = own.start([then]);
    await s.tap(THEN, "Code");
    await s.tap(THEN, "New session");
    await s.fill(THEN, "Describe the task", `tool run_command {"command":"${RAN}"} say 15`);
    await wait(1500);
    await s.tap(THEN, "Send");
    await s.sees(THEN, "Run this command?");
    // A press right after the question came up doesn't count.
    await wait(2000);
    await s.tap(THEN, "Run");
    await s.sees(THEN, "word15");
    await s.tap(THEN, "Settings");
    await s.tap(THEN, "Start at login");
    await s.tap(THEN, "Models");
    await s.tap(THEN, "API keys");
    await s.tap(THEN, "Custom server");
    await s.fill(THEN, "Server address", shop.url);
    await s.fill(THEN, "API key", KEY);
    await s.fill(THEN, "Name", "Garage");
    await wait(1000);
    await s.tap(THEN, "Save");
    await s.sees(THEN, "Garage");
    if ((await s.shows(THEN)).includes("is forgotten when you quit")) throw new Error("This computer has no keychain to try it with.");
    await closes(THEN, app);
    if (there().join() !== old) throw new Error(`0.7.0 keeps its data in ${there().join(" and ")}.`);
    if (holds(old, [KEY]).size) throw new Error("The key is in a file as it is.");
    cpSync(old, kept, { recursive: true, verbatimSymlinks: true });
    step("0.7.0 has a session and a provider's key, and starts at login.");

    if (mac) step(readyForNext(then.replace(/\.app\/.*/, ".app"), by, keychain, BEFORE));
    if (how === "update") {
      server = await serve(by);
      await brokenOff();
      if ((await versionOf(then)) !== "0.7.0") throw new Error("It isn't 0.7.0 any more: the update wasn't broken off.");
      if (there().join() !== old) throw new Error("The data folder was renamed before the next version was there.");
      app = own.start([then]);
      await hasSession(THEN);
      step("The update was broken off halfway: 0.7.0 starts, with everything.");
      await s.sees(THEN, `${next} is ready`, 240);
      // As above: a press right after the question came up doesn't count.
      await wait(2000);
      await s.tap(THEN, "Restart Now");
      await until(`${next} is in place`, async () => (await versionOf(now)) === next, () => s.shows(THEN), 240);
      // It opens by itself.
      await hasSession(APP);
      await hasKey(APP);
      await closes(APP);
      if (now !== then && existsSync(then)) throw new Error("The program is there under its old name too.");
    } else {
      await brokenOff();
      if (there().join() !== old) throw new Error("The package changed the user's data.");
      await does(`sudo dpkg --configure -a; ${by}`);
      if ((await versionOf(now)) !== next) throw new Error(`It is ${await versionOf(now)}, not ${next}.`);
      step("The update was broken off halfway, and goes through the next time.");
      await wholeAgain();
    }
    onlyNew();
    if (holds(data, [KEY]).size) throw new Error("The key is in a file as it is.");
    const login = atLogin();
    if (!login || (now !== then && login.said.includes(PROGRAM_BEFORE))) throw new Error(`At login it starts ${login?.said ?? "nothing"}.`);
    // A log tells what was. Anything else with the old folder's name in it would look for something there.
    const files = readdirSync(data, { recursive: true }).filter((f) => !f.startsWith("logs") && lstatSync(path.join(data, f)).isFile());
    const naming = files.filter((f) => [old, JSON.stringify(old).slice(1, -1)].some((words) => readFileSync(path.join(data, f)).includes(words)));
    if (naming.length) throw new Error(`These name the old folder: ${naming.join(", ")}`);
    step(`${was} became ${next}. The session, the key and the start at login (${login.said}) are there, under the new name only.`);

    for (const ms of [40, 150, 400, 1200]) {
      backTo070();
      const first = own.start([now]);
      await wait(ms);
      await own.stop(first, "SIGKILL");
      // Its host ends by itself, and may still write.
      await wait(3000);
      const [is, ...both] = there();
      if (!is || both.length || !holds(is, [RAN]).size) throw new Error(`After ${ms} ms there is ${there().join(" and ") || "nothing"}, without the session or twice.`);
      await wholeAgain();
      onlyNew();
      step(`Its first start was ended after ${ms} ms, with the data in "${path.basename(is)}": the next start has everything.`);
    }

    cpSync(kept, old, { recursive: true, verbatimSymlinks: true });
    const untouched = sums(old);
    await wholeAgain();
    if (there().length !== 2 || sums(old) !== untouched) throw new Error("The old folder was changed, though the new one is there.");
    step("With both folders there, the new one is used and the old one is left as it is.");
  } catch (e) {
    await s.picture(path.join(process.cwd(), "screen.png"));
    tellLogs([old, data]);
    throw e;
  } finally {
    server?.closeAllConnections();
    server?.close();
    await own.stopAll();
    model.stop();
    shop.stop();
    keychain?.remove();
  }
}
