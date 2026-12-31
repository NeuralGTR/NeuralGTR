// Uses an installed app as a person does (try.mjs use): its first start, a session against a made-up model with a command and a question, closing it
// and starting it again, a second start, starting at login, an update while a session is running, and uninstalling it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { until, wait } from "./app-page.mjs";
import { serve } from "./serve.mjs";
import { ID, OWN, PROGRAM } from "./stage.mjs";
import { ownKeychain, readyForNext } from "./throwaway.mjs";
import { APP, dataOf, flatpakOf, holds, onlyForGitHub, programs, run, screen, shell, stillThere, tellLogs } from "./trial.mjs";

const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const FIELD = "Describe the task";
/** Some of a long reply, past what the shorter ones had: its first words are soon out of sight. */
const WORDS = /word(2[1-9]|[3-9]\d|\d{3,})/;
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

/** The welcome's button for the hosted models, as it is read out. Its words are ICU's, where a ' is written twice. */
const { routes, setup } = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../web/src/messages/en/chat.json"), "utf8")).welcomeDialog;
export const HOSTED = `${routes.hosted}. ${routes.hostedText}`.replaceAll("''", "'");
/** The whole setup of the first start: the look as it is, no account, what is on left on, the hosted models. */
export const SETUP = [setup.continue, setup.continueWithout, setup.continue, HOSTED];

/** What the system has for starting it at login, and what that starts; null when there is nothing. */
export function atLogin() {
  if (windows) {
    try {
      const all = execFileSync("reg", ["query", RUN_KEY, "/v", ID], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const words = /REG_SZ\s+(.*?)\r?\n/.exec(all)?.[1];
      return words ? { said: words, start: shell(words) } : null;
    } catch {
      return null;
    }
  }
  const file = mac
    ? path.join(os.homedir(), "Library", "LaunchAgents", `${ID}.plist`)
    : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "autostart", `${ID}.desktop`);
  if (!existsSync(file)) return null;
  const start = mac ? JSON.parse(execFileSync("plutil", ["-extract", "ProgramArguments", "json", "-o", "-", file], { encoding: "utf8" })) : ["gio", "launch", file];
  return { said: mac ? start.join(" ") : /^Exec=(.*)$/m.exec(readFileSync(file, "utf8"))[1], start };
}

/** `more` after `--`: `update <folder of the next version's packages> <version>` for an app that updates itself, `replace <command> <version>` for one that is
 * updated by what installed it, `remove <command>`. */
export async function uses(all, folder) {
  const middle = all.indexOf("--");
  const command = middle < 0 ? all : all.slice(0, middle);
  const then = {};
  for (let i = command.length + 1; i < all.length; ) {
    const what = all[i++];
    if (!["update", "replace", "remove"].includes(what)) throw new Error(`After --: update, replace or remove, not ${what}.`);
    then[what] = what === "remove" ? [all[i++]] : [all[i++], all[i++]];
    if (then[what].includes(undefined)) throw new Error(`${what} needs more words.`);
  }
  const data = dataOf(command, OWN);
  onlyForGitHub([data]);
  if (atLogin()) throw new Error("It starts at login already.");

  const { startProvider } = await import("../crates/ngtr-native/tests/whole/provider.mjs");
  const s = screen(folder);
  const model = await startProvider();
  // Below the home folder, as a Flatpak has a /tmp of its own.
  const garden = mkdtempSync(path.join(os.homedir(), "ngtr-garden-"));
  const own = programs({ NEURALGTR_API_URLS: model.url.replace(/\/v1$/, "") });
  const begun = Date.now();
  const step = (words) => console.log(`${String(Math.round((Date.now() - begun) / 1000)).padStart(4)} s  ${words}`);
  const version = async () => (await run(command[0], [...command.slice(1), "--version"])).said.split(/\s+/).pop();
  const does = async (words) => {
    const [first, ...rest] = shell(words);
    const { code, said } = await run(first, rest, 10, { PATH: process.env.PATH });
    if (code !== 0) throw new Error(`${words} ended with ${code}:\n${said}`);
  };
  /** Why it may still be there: what runs, whether a reply is still being written, and whether a window of it is up. */
  const left = async () => {
    const programs = await stillThere([ID, PROGRAM, command[0]], PROGRAM).catch((e) => e.message);
    const reply = model.open.size ? "A reply is still being written" : `No reply is being written${holds(data, ["word2000"]).size ? ", and the long one is kept" : ""}`;
    return `${programs}\n${reply}.\nIts windows:\n${await s.shows(APP).catch((e) => e.message)}`;
  };
  const ended = async (child, seconds) => {
    await until("The program ends", () => child.exitCode !== null || child.signalCode, left, seconds);
    if (child.exitCode !== 0) throw new Error(`It ended with ${child.exitCode ?? child.signalCode}.`);
  };
  /** Closes it as a user does. The next start would only bring back one that is still closing. */
  const closes = async (child, seconds = 60) => {
    await s.quit(APP);
    if (child) return ended(child, seconds);
    const name = path.basename(command[0]);
    const runs = async () => {
      if (windows) return (await run("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/NH"], 1)).said.includes(name);
      return (await run("pgrep", ["-f", mac ? `^${command[0]}` : "^([^ ]*/)?neuralgtr-desktop( |$)"], 1)).code === 0;
    };
    await until("No program of it is left", async () => !(await runs()), left, seconds);
  };
  /** Sends a message in the open session. */
  const tell = async (words) => {
    await s.fill(APP, FIELD, words);
    await wait(1500);
    await s.tap(APP, "Send");
  };
  /** Answers what the session asks. A press right after the question came up doesn't count, as it may have been meant for what was there before. */
  const answer = async (question, button) => {
    await s.sees(APP, question);
    await wait(2000);
    await s.tap(APP, button);
  };
  const FIRST = 'tool run_command {"command":"echo used > used.txt"} say 15';
  const session = async () => {
    await s.tap(APP, "Code");
    await s.sees(APP, "echo used > used.txt");
    await s.sees(APP, "word20");
  };

  let app = null;
  const keychain = mac ? ownKeychain() : null;
  try {
    app = own.start(command);
    for (const button of SETUP) await s.tap(APP, button);
    await s.sees(APP, "New chat");
    await closes(app);
    if (!existsSync(data)) throw new Error(`It kept nothing in ${data}.`);
    step("The first start, and it closes.");

    // Which folder is the system's own dialog to ask, so the project is put where the app keeps them.
    writeFileSync(path.join(data, "code-projects.json"), JSON.stringify([{ id: "p1", name: "garden", root: garden, network: true, addedAt: 1 }]));
    app = own.start(command);
    await s.tap(APP, "Code");
    await s.tap(APP, "New session");
    await tell(FIRST);
    await s.sees(APP, "Run this command?");
    if (existsSync(path.join(garden, "used.txt"))) throw new Error("The command ran before the yes.");
    await answer("Run this command?", "Run");
    await s.sees(APP, "word15");
    if (!existsSync(path.join(garden, "used.txt"))) throw new Error("The command didn't run after the yes.");
    // The answer is what the made-up model goes by, so these words come only once it has it.
    await tell('tool ask_user {"question":"Which color?","choices":["say 20 in blue","Green"]}');
    await answer("Which color?", "say 20 in blue");
    await s.sees(APP, "word20");
    step("A session: a command that was allowed, and a question that was answered.");

    await closes(app);
    app = own.start(command);
    await session();
    step("Closed and started again, the session is there.");

    await s.minimize(APP);
    await wait(2000);
    await ended(own.start(command), 60);
    await s.comesBack(APP);
    if (mac) {
      // As from the Dock or the Applications folder.
      await s.minimize(APP);
      await wait(2000);
      await run("/usr/bin/open", [command[0].replace(/\.app\/.*/, ".app")]);
      await s.comesBack(APP);
    }
    if (app.exitCode !== null) throw new Error("The first one ended.");
    step("A second start brings the window of the first back.");

    await s.tap(APP, "Settings");
    await s.tap(APP, "Start at login");
    const entry = await until("An entry for the login", atLogin, () => s.shows(APP), 20);
    await closes(app);
    // What the system does at the login.
    own.start(entry.start);
    await session();
    await s.tap(APP, "Settings");
    await s.tap(APP, "Start at login");
    await until("No entry for the login", () => !atLogin(), () => s.shows(APP), 20);
    await closes();
    step(`Starting at login: on, it starts it (${entry.said}), and off again.`);

    if (then.update) await updatesItself(...then.update);
    if (then.replace) await isReplaced(...then.replace);

    if (then.remove) {
      if (windows) {
        // Its uninstaller takes the entry away.
        app = own.start(command);
        await s.tap(APP, "Settings");
        await s.tap(APP, "Start at login");
        await until("An entry for the login", atLogin, () => s.shows(APP), 20);
        await closes(app);
      }
      await does(then.remove[0]);
      const there = async () => (flatpakOf(command) ? (await run(command[0], ["info", flatpakOf(command)])).code === 0 : existsSync(command[0]));
      // The Windows uninstaller goes on after its first program has ended.
      await until("The app is gone", async () => !(await there()), () => command.join(" "), 60);
      if (atLogin()) throw new Error("It would still start at login.");
      if (holds(data, ["echo used > used.txt", "Which color?"]).size < 2) throw new Error("The user's session went with the app.");
      if (!existsSync(path.join(garden, "used.txt"))) throw new Error("The project's file went with the app.");
      step("Uninstalled, and what the user has is still there.");
    }
  } catch (e) {
    await s.picture(path.join(process.cwd(), "screen.png"));
    tellLogs([data]);
    throw e;
  } finally {
    await own.stopAll();
    // One that the system or an update started isn't a child of this.
    if (windows) await run("taskkill", ["/F", "/T", "/IM", path.basename(command[0])], 1).catch(() => undefined);
    else if (mac) await run("/usr/bin/pkill", ["-f", `^${command[0]}`], 1).catch(() => undefined);
    model.stop();
    keychain?.remove();
    for (const f of [data, garden]) rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }

  /** It finds the next version by itself while a reply is being written, and takes it when the user says so. */
  async function updatesItself(packages, next) {
    const before = await version();
    let letGo;
    const server = await serve(packages, { until: new Promise((r) => (letGo = r)) });
    try {
      own.start(command);
      await session();
      await tell("say 2000 slowly");
      await s.sees(APP, WORDS);
      letGo();
      await s.sees(APP, `${next} is ready`, 180);
      if ((await version()) !== before) throw new Error("It was put in place before the user said so.");
      if (!model.open.size) throw new Error("The reply had ended by then.");
      if (mac) step(readyForNext(command[0].replace(/\.app\/.*/, ".app"), packages, keychain));
      // A press in the first half second of a question doesn't count.
      await wait(2000);
      await s.tap(APP, "Restart Now");
      await until(`${next} is in place`, async () => (await version().catch(() => null)) === next, () => s.shows(APP), 240);
      // It opens again by itself.
      await s.tap(APP, "Code");
      await s.sees(APP, WORDS);
      if (!holds(data, ["say 2000 slowly"]).size) throw new Error("The last message isn't kept.");
      // The reply goes on by itself (2000 words take two minutes), and so does the app without its window, until it is written. On macOS quitting ends both.
      await closes(null, 240);
      if (!mac && !holds(data, ["word2000"]).size) throw new Error("The app ended before the reply did.");
    } finally {
      letGo();
      server.closeAllConnections();
      server.close();
    }
    step(`${before} updated itself to ${next} during a reply, and the session is there.`);
  }

  /** Whatever installed it puts the next version in its place while a reply is being written. */
  async function isReplaced(by, next) {
    const before = await version();
    app = own.start(command);
    await session();
    await tell("say 1200 slowly");
    await s.sees(APP, WORDS);
    await does(by);
    if ((await version()) !== next) throw new Error(`It is ${await version()}, not ${next}.`);
    if (!model.open.size) console.log("The reply ended before the new version was in place.");
    await s.sees(APP, "word1200", 180);
    // The one that is still running does a whole turn too.
    await tell('tool run_command {"command":"echo again > again.txt"} say 25');
    await answer("Run this command?", "Run");
    await s.sees(APP, "word25");
    await closes(app);
    app = own.start(command);
    await s.tap(APP, "Code");
    await s.sees(APP, "echo again > again.txt");
    await closes(app);
    step(`${before} became ${next} under a running session, which went on, and the next start has it.`);
  }
}
