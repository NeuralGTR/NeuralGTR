// Tries a packaged app: that it opens its window and reaches its host with nothing but its own files, and takes no other host.
//   node app/packaging/try.mjs start <program> [words before its options...]
//   node app/packaging/try.mjs link <program>
//   node app/packaging/try.mjs changed <program>
//   node app/packaging/try.mjs meet <the package's Node> [words before its options...]
//   node app/packaging/try.mjs handover <program> [words before its options...] -- <the Electron app's program> [words before its options...]
//   node app/packaging/try.mjs use <program> [words before its options...] -- update <folder> <version> | replace <command> <version> | remove <command>
//   node app/packaging/try.mjs update <program> <folder of the newer version's packages> <newer version>
// NGTR_TRY_PAGES=no expects a computer without a web view, where the app starts all the same; otherwise it must draw a page.
// NGTR_TRY_ENGINE says what is expected of the browser engine in the package: yes when nothing is said, none for a package without one, there where it is
// whole but may not run (an app for Intel on Apple silicon), or ended
// where the machine gives Chromium no sandbox, so that it has to refuse.
// `link` is for an installed app on a computer that never had it, such as CI's: it puts two sessions into the app's usual data
// folder and has the system open a link to each, first with the app closed and then with it open. It ends the app and takes the folder away.
// `changed` is for a copy of a Mac app: it changes one file of the host at a time, and the app mustn't reach its host. Then one of the browser engine, which mustn't start.
// `meet` is for a Flatpak or a Snap: that what runs in it reaches ~/.neuralgtr/handover, where the two desktop apps meet.
// `handover` and `use` run on GitHub's machines only, as they use an installed app's own folders and delete them at the end. They press the buttons a
// user would, by name, through what the system offers screen readers (press/).
// `handover` (handover.mjs) carries a large made-up install from the Electron app: a no first, then a copy that is broken off from each side, then one
// that goes through, and no key with it. Then the Electron app must still have everything.
// `use` (use.mjs) is a person's day with one package: first start, a session, quitting, starting again, a second start, starting at login, an update during a
// reply, uninstalling. `update` after its -- is for an app that updates itself, `replace` for one that a package manager updates.
// `update` serves the packages on this computer, signed with NGTR_UPDATE_SIGNING_KEY, for a program built with that key and
// NGTR_UPDATE_FEED=http://127.0.0.1:47391/latest.json. It gives an answer signed with another key first, then a changed file, and after the update
// an older version: each must be refused. NGTR_TRY_PORT gives the feed another port.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { until } from "../../desktop/scripts/app-page.mjs";
import { handsOver } from "./handover.mjs";
import { answer, serve } from "./serve.mjs";
import { env, run, uncounted, usualData } from "./trial.mjs";
import { uses } from "./use.mjs";

const [what, program, ...more] = process.argv.slice(2);
const data = path.join(mkdtempSync(path.join(os.tmpdir(), "ngtr-try-")), "data");

/**
 * Whoever starts an installed app with a host of their own would be given what the system's keychain holds for it. The one
 * offered here would leave a file behind.
 */
async function keepsItsHost(command, before) {
  const dir = path.dirname(data);
  const [host, ran] = [path.join(dir, "other-host.cjs"), path.join(dir, "other-host-ran")];
  writeFileSync(host, `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "");`);
  const { code, said } = await run(command, [...before, "--check", "--data", data, "--node", process.execPath, "--app-host", host]);
  if (code === 0 || !said.includes("runs only its own host") || existsSync(ran)) throw new Error(`It took another host (${code}):\n${said}`);
  console.log("Another host is refused.");
}

async function starts(command = program, before = []) {
  await keepsItsHost(command, before);
  const begun = Date.now();
  const { code, said } = await run(command, [...before, "--check", "--data", data]);
  const file = path.join(data, "logs", "main.log");
  const log = existsSync(file) ? readFileSync(file, "utf8") : "(no log)";
  if (code !== 0) throw new Error(`It ended with ${code}:\n${said}\n${log}`);
  const wanted = process.env.NGTR_TRY_PAGES === "no" ? "no" : "yes";
  if (!said.split(/\r?\n/).some((l) => l.startsWith(`pages: ${wanted}`))) throw new Error(`Expected "pages: ${wanted}":\n${said}`);
  // What it says of the browser engine it came with: that it loads a page, or why not (`engine_runs` in crates/ngtr-native).
  const engine = process.env.NGTR_TRY_ENGINE ?? "yes";
  const is = /^engine: (?!after)(\w+)/m.exec(said)?.[1];
  if (engine === "there" ? !is || ["none", "damaged"].includes(is) : is !== engine) throw new Error(`Expected "engine: ${engine}":\n${said}`);
  console.log(`It opened, reached its host and closed in ${((Date.now() - begun) / 1000).toFixed(1)} s. ${said}`);
  for (const line of log.split("\n")) if (/ (Start|Stop): /.test(line)) console.log(line);
}

async function version() {
  const { said } = await run(program, ["--version"]);
  return said.split(" ").pop();
}

/** As a press on a link does it: the system decides which program that is. */
function press(link) {
  const [command, args] = { darwin: ["/usr/bin/open", [link]], win32: ["rundll32.exe", ["url.dll,FileProtocolHandler", link]] }[process.platform] ?? ["xdg-open", [link]];
  spawn(command, args, { env, stdio: "inherit", detached: true }).unref();
}

/** Ends the app, and waits until its host has ended too: that one still writes to the log then, and would make a deleted folder again. */
async function end() {
  const windows = process.platform === "win32";
  // Not this script, whose own command names the program too. On Linux it is started by its name alone.
  const own = process.platform === "darwin" ? `^${program}` : `^([^ ]*/)?${path.basename(program)}( |$)`;
  const quiet = (command, args) => {
    try {
      execFileSync(command, args, { stdio: "ignore" });
      return true;
    } catch {
      // There is none.
      return false;
    }
  };
  if (windows) return void quiet("taskkill", ["/F", "/T", "/IM", path.basename(program)]);
  quiet("pkill", ["-f", own]);
  const folder = process.platform === "darwin" ? program.replace(/\/MacOS\/.*/, "") : path.dirname(program);
  await until("The app and its host end", () => !quiet("pgrep", ["-f", own]) && !quiet("pgrep", ["-f", `^${folder}/`]), () => "", 30);
}

async function links() {
  const folder = usualData();
  if (existsSync(folder)) throw new Error(`${folder} is there already. This is for a computer that never had the app.`);
  const sessions = path.join(folder, "code-sessions");
  mkdirSync(sessions, { recursive: true });
  const now = Date.now();
  const ids = ["linkone", "linktwo"];
  for (const id of ids) {
    const session = { id, projectId: "none", title: id, createdAt: now, updatedAt: now, items: [], todos: [], mode: "ask" };
    writeFileSync(path.join(sessions, `${id}.json`), JSON.stringify(session));
  }
  uncounted(folder);
  // The app writes down which session its window shows.
  const kept = path.join(folder, "native-windows.json");
  const shown = () => (existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")).windows?.[0]?.active : undefined);
  try {
    for (const id of ids) {
      press(`neuralgtr://session/${id}`);
      for (let i = 0; shown() !== id; i++) {
        if (i === 120) {
          const log = path.join(folder, "logs", "main.log");
          throw new Error(`The link to ${id} wasn't followed; it shows ${shown()}.\n${existsSync(log) ? readFileSync(log, "utf8") : "(no log)"}`);
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      console.log(`The system opened the app at ${id}.`);
    }
  } finally {
    await end();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

async function meets() {
  const folder = path.join(os.homedir(), ".neuralgtr", "handover");
  if (existsSync(folder)) throw new Error(`${folder} is there already. This is for a computer that never had the app.`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const address = path.join(folder, "door");
  const word = String(Math.random());
  const server = net.createServer((s) => s.end(word)).listen(address);
  try {
    await new Promise((r) => server.on("listening", r));
    const inside = `const at = require("node:path").join(require("node:os").homedir(), ".neuralgtr", "handover", "door");
      require("node:net").connect(at).on("data", (d) => console.log("said " + d)).on("error", (e) => { console.error(e); process.exitCode = 1; });`;
    const { code, said } = await run(program, [...more, "-e", inside]);
    if (code !== 0 || !said.includes(`said ${word}`)) throw new Error(`It doesn't reach ${address} (${code}):\n${said}`);
    console.log("It reaches the folder where the apps meet.");
  } finally {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

async function changed() {
  const resources = path.join(path.dirname(program), "..", "Resources");
  for (const name of ["host/app-host.js", "host/app-host-chats.cjs", "host/app-host-child.cjs", "web/server.js", "agent-host/host.cjs", "host-files.txt"]) {
    const file = path.join(resources, name);
    const was = readFileSync(file);
    writeFileSync(file, Buffer.concat([was, Buffer.from("\n")]));
    const { code, said } = await run(program, ["--check", "--data", data]);
    // The one before too: a helper that is refused is started again and again, which soon fills a log.
    const logs = ["main.log.1", "main.log"].map((f) => path.join(data, "logs", f)).filter((f) => existsSync(f));
    const all = [said, ...logs.map((f) => readFileSync(f, "utf8"))].join("\n");
    writeFileSync(file, was);
    rmSync(data, { recursive: true, force: true });
    if (!/isn't the app's own/.test(all)) throw new Error(`Nothing refused a changed ${name} (${code}):\n${all}`);
    console.log(`A changed ${name} is refused.`);
  }
  // Of the engine a file that isn't a program: it is looked at all the same.
  const file = path.join(resources, "browser", "licenses", "chromium-LICENSE.txt");
  const was = readFileSync(file);
  writeFileSync(file, Buffer.concat([was, Buffer.from("\n")]));
  const { said } = await run(program, ["--check", "--data", data]);
  writeFileSync(file, was);
  rmSync(data, { recursive: true, force: true });
  if (!said.split(/\r?\n/).includes("engine: damaged")) throw new Error(`A changed browser engine wasn't refused:\n${said}`);
  console.log("A changed browser engine is refused.");
  await starts();
}

async function updates() {
  const [folder, wanted] = more;
  const before = await version();
  if (before === wanted) throw new Error(`It is ${wanted} already.`);
  const state = { spoil: true };
  const server = await serve(folder, state);
  const dir = path.dirname(data);
  try {
    const stranger = path.join(dir, "stranger.pem");
    execFileSync(process.execPath, [path.join(import.meta.dirname, "release.mjs"), "key", stranger], { stdio: "ignore" });
    state.answer = answer(folder, { ...process.env, NGTR_UPDATE_SIGNING_KEY: readFileSync(stranger, "utf8") });
    const forged = await run(program, ["--update", "--data", data]);
    if (forged.code === 0 || (await version()) !== before) throw new Error(`An answer signed with another key was taken: ${forged.said}`);
    console.log(`An answer signed with another key is refused: ${forged.said.trim()}`);
    delete state.answer;
    const bad = await run(program, ["--update", "--data", data]);
    if (bad.code === 0 || (await version()) !== before) throw new Error(`A changed file was installed: ${bad.said}`);
    console.log(`A changed file is refused: ${bad.said.trim()}`);
    state.spoil = false;
    const good = await run(program, ["--update", "--data", data], 10);
    if (good.code !== 0) throw new Error(`The update failed: ${good.said}`);
    // On Windows the installer goes on after the app has ended.
    for (let i = 0; (await version().catch(() => null)) !== wanted; i++) {
      if (i === 180) throw new Error(`It is still ${await version()}, not ${wanted}.`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log(`${before} updated itself to ${wanted}.`);
    // The same files under an older version's names, signed with the right key.
    const old = path.join(dir, "older");
    mkdirSync(old);
    for (const f of readdirSync(folder).filter((f) => f.includes(wanted))) copyFileSync(path.join(folder, f), path.join(old, f.replace(wanted, "0.0.1")));
    state.answer = answer(old);
    const back = await run(program, ["--update", "--data", data]);
    if (!back.said.includes("is up to date") || (await version()) !== wanted) throw new Error(`An older version was taken: ${back.said}`);
    console.log("An older version is refused.");
  } finally {
    server.closeAllConnections();
    server.close();
  }
  await starts();
}

try {
  if (what === "start") await starts(program, more);
  else if (what === "update") await updates();
  else if (what === "link") await links();
  else if (what === "changed") await changed();
  else if (what === "meet") await meets();
  else if (what === "handover") await handsOver([program, ...more], path.dirname(data));
  else if (what === "use") await uses([program, ...more], path.dirname(data));
  else throw new Error("Say start, link, changed, meet, handover, use or update.");
} finally {
  // Something it started may take a moment to let go of its files.
  rmSync(path.dirname(data), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
