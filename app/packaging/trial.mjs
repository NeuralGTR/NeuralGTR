// What the trials of packaged apps share (try.mjs, use.mjs, handover.mjs): starting them as a computer without Node would, reading and pressing
// what a window shows through what the system offers screen readers (press/), and ending them.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { until, wait } from "../../desktop/scripts/app-page.mjs";
import { ID, OWN, PROGRAM } from "./stage.mjs";

const mac = process.platform === "darwin";
const windows = process.platform === "win32";

/** A computer without Node, and without what this script was started with. */
export const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NODE|npm_|NGTR_|NEURALGTR_)/i.test(k)));
if (!windows) env.PATH = "/usr/bin:/bin";

/** How screen readers find the app: by its id on macOS, where the Electron app has the same name, else by its program. */
export const APP = mac ? ID : PROGRAM;

/** Words for the system's own shell, which on Windows takes them as they are. */
export const shell = (words) => (windows ? ["cmd.exe", "/d", "/s", "/c", `"${words}"`] : ["bash", "-c", words]);
const asIs = (command) => ({ windowsVerbatimArguments: command === "cmd.exe" });

/** As the Finder starts an app: with 256 files open at most, where a shell on GitHub's Macs allows far more. */
const opened = (command, args) => (mac ? ["/bin/sh", ["-c", 'ulimit -S -n 256 && exec "$@"', "sh", command, ...args]] : [command, args]);

export function run(command, args, minutes = 4, more = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(...opened(command, args), { env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"], ...asIs(command) });
    let said = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (said += d));
    const late = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${command} ${args.join(" ")} took more than ${minutes} minutes:\n${said}`));
    }, minutes * 60_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(late);
      resolve({ code, said: said.trim() });
    });
  });
}

/** Where an installed app keeps its data (docs/product/desktop-core.md#packages). */
export function usualData(name = OWN) {
  if (mac) return path.join(os.homedir(), "Library", "Application Support", name);
  if (windows) return path.join(process.env.APPDATA, name);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), name);
}

/** The Flatpak that this command starts. It keeps its data in a folder of its own. */
export const flatpakOf = (command) => (path.basename(command[0]) === "flatpak" ? command.at(-1) : null);
export const dataOf = (command, name) => (flatpakOf(command) ? path.join(os.homedir(), ".var", "app", flatpakOf(command), "config", name) : usualData(name));

/** These trials use the folders and settings an installed app uses, and delete them at the end: never where someone may have some. */
export function onlyForGitHub(folders) {
  if (process.env.GITHUB_ACTIONS !== "true") throw new Error("This is only for GitHub's machines.");
  for (const f of folders) {
    if (existsSync(f)) throw new Error(`${f} is there already, with ${readdirSync(f).join(", ") || "nothing in it"}. This is for a computer that never had the app.`);
  }
}

/** Nobody uses this copy, so it mustn't be counted (docs/product/analytics.md#app-installs). */
export function uncounted(folder) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "install-count.json"), JSON.stringify({ last: null, off: true, used: false }));
}

/** Which of the words are in a file below the folder, also as Windows and Chromium write text. */
export function holds(folder, words) {
  const found = new Set();
  if (!existsSync(folder)) return found;
  for (const f of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    let bytes;
    try {
      bytes = readFileSync(path.join(f.parentPath, f.name));
    } catch {
      continue; // It went away, or is held by the app.
    }
    for (const w of words) if (bytes.includes(w) || bytes.includes(Buffer.from(w, "utf16le"))) found.add(w);
  }
  return found;
}

/** The screen, as a screen reader has it. `folder` is where the Mac's helper is built. Screen readers get the program's own name on Linux. */
export function screen(folder) {
  const presses = path.join(import.meta.dirname, "press");
  let helper = ["python3", path.join(presses, "linux.py")];
  if (windows) helper = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(presses, "windows.ps1")];
  if (mac) {
    helper = [path.join(folder, "press")];
    execFileSync("swiftc", ["-O", path.join(presses, "mac.swift"), "-o", helper[0]], { stdio: "inherit" });
  }
  const does = (args, more) => run(helper[0], [...helper.slice(1), ...args], 1, more);
  const shows = async (app) => (await does(["read", app])).said;
  const done = (what, app, args, more, seconds) => {
    let last = "";
    const once = async () => {
      const { code, said } = await does([...args], more);
      last = said;
      return code === 0;
    };
    return until(`${app}: ${what}`, once, async () => `${last}\n${await shows(app)}`, seconds);
  };
  return {
    shows,
    sees: (app, words, seconds) => until(`${app} says "${words}"`, async () => (words instanceof RegExp ? words.test(await shows(app)) : (await shows(app)).includes(words)), () => shows(app), seconds),
    /** Presses a button by its name, `near` some words when there are several. */
    tap: (app, button, near) => done(`"${button}"`, app, ["press", app, button, ...(near ? [near] : [])]),
    /** Puts words into the field whose name has these in it. */
    fill: (app, field, words) => done(`words in "${field}"`, app, ["fill", app, field], { NGTR_PRESS_WORDS: words }),
    minimize: (app) => done("minimizing", app, ["minimize", app]),
    comesBack: (app) => done("coming back", app, ["front", app], {}, 20),
    /** Closes it as a user does, and waits until no window of it is left. */
    async quit(app) {
      await done("quitting", app, ["quit", app]);
      await until(`${app} ends`, async () => (await does(["front", app])).code !== 0, () => shows(app), 60);
    },
    /** What was on the screen, for the workflow to keep. There is only made-up data on it. */
    async picture(file) {
      const never = () => undefined;
      if (mac) await run("/usr/sbin/screencapture", ["-x", file], 1).catch(never);
      else if (windows) await does(["picture", file]).catch(never);
      else {
        await run("import", ["-window", "root", file], 1).catch(never);
        console.log((await run("xwininfo", ["-root", "-tree"], 1).catch(() => ({ said: "" }))).said);
      }
    },
  };
}

/** Of a list of programs (`{ pid, parent, words }`), those whose command has one of the names in it, with what started them and what they started. */
export function related(all, names) {
  const by = new Map(all.map((p) => [p.pid, p]));
  const keep = new Set();
  const add = (p, next) => {
    for (const seen = new Set(); p && !seen.has(p.pid); p = next(p)) {
      seen.add(p.pid);
      keep.add(p.pid);
    }
  };
  const own = all.filter((p) => names.some((n) => p.words.toLowerCase().includes(n.toLowerCase())));
  for (const p of own) add(p, (one) => by.get(one.parent));
  for (let more = own.map((p) => p.pid); more.length; ) {
    more = all.filter((p) => more.includes(p.parent) && !keep.has(p.pid)).map((p) => p.pid);
    for (const pid of more) keep.add(pid);
  }
  return all.filter((p) => keep.has(p.pid));
}

/** What still runs of an app that should have ended: each program with its parent and command line, and on Linux what the threads of the app itself,
 * whose program is `name`, wait for. */
export async function stillThere(names, name) {
  let all;
  if (windows) {
    const ask = "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToString('HH:mm:ss'), $(if ($_.CommandLine) { $_.CommandLine } else { $_.Name }) }";
    all = (await run("powershell.exe", ["-NoProfile", "-Command", ask], 1)).said;
  } else all = (await run("ps", ["-ww", "-A", "-o", "pid=,ppid=,etime=,args="], 1)).said;
  const listed = all.split("\n").flatMap((line) => {
    const [, pid, parent, since, words] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*?)\s*$/.exec(line) ?? [];
    return pid ? [{ pid, parent, since, words }] : [];
  });
  const left = related(listed, names);
  const said = left.map((p) => `${p.pid} (from ${p.parent}, ${p.since}) ${p.words.slice(0, 400)}`);
  if (process.platform !== "linux") return said.join("\n");
  for (const { pid } of left.filter((p) => path.basename(p.words.split(" ")[0]) === name)) {
    // One that waits for the next event is fine; one that waits for a lock or an answer is stuck.
    const threads = 'for t in /proc/$0/task/*; do echo "$(cat $t/comm): $(cat $t/wchan)"; done; command -v gdb > /dev/null && sudo -n gdb -p $0 -batch -ex "thread apply all backtrace 25" 2>&1 | grep -E "^(Thread|#)"';
    said.push(`The threads of ${pid}:`, (await run("bash", ["-c", threads, pid], 1).catch((e) => ({ said: e.message }))).said);
  }
  return said.join("\n");
}

/** The end of each app's own log, for a trial that failed. */
export function tellLogs(folders) {
  for (const f of folders) {
    const log = path.join(f, "logs", "main.log");
    if (existsSync(log)) console.log(`== ${log}\n${readFileSync(log, "utf8").slice(-6000)}`);
  }
}

/** Programs started with these variables too, and ended again, whole. */
export function programs(more) {
  const all = [];
  const signal = (child, name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      // It has ended.
    }
  };
  const stop = async (child, how = "SIGTERM") => {
    if (child.exitCode !== null || child.signalCode) return;
    const gone = new Promise((r) => child.once("exit", r));
    // What runs in it isn't a child of this.
    if (child.flatpak) await run("flatpak", ["kill", child.flatpak], 1);
    if (windows) execFileSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
    else signal(child, how);
    await Promise.race([gone, wait(20_000)]);
    if (!windows && child.exitCode === null && !child.signalCode) signal(child, "SIGKILL");
  };
  return {
    start(command, args = []) {
      const flatpak = flatpakOf(command);
      // A Flatpak gets nothing of this environment unless it is told to.
      const words = flatpak ? [...command.slice(1, -1), ...Object.entries(more).map(([k, v]) => `--env=${k}=${v}`), flatpak] : command.slice(1);
      const child = spawn(command[0], [...words, ...args], { env: { ...env, ...more }, stdio: "inherit", detached: !windows, ...asIs(command[0]) });
      child.flatpak = flatpak;
      // So that a window that stops answering can be told from an app that crashed.
      child.on("exit", (code, signal) => console.log(`${path.basename(flatpak ?? command[0])} ended: ${signal ?? code}`));
      all.push(child);
      return child;
    },
    stop,
    async stopAll() {
      for (const c of all) await stop(c).catch(() => undefined);
    },
  };
}
