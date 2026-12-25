// Tries a packaged app: that it opens its window and reaches its host with nothing but its own files, and takes no other host.
//   node app/packaging/try.mjs start <program> [words before its options...]
//   node app/packaging/try.mjs link <program>
//   node app/packaging/try.mjs changed <program>
//   node app/packaging/try.mjs meet <the package's Node> [words before its options...]
//   node app/packaging/try.mjs handover <program> [words before its options...] -- <the Electron app's program> [words before its options...]
//   node app/packaging/try.mjs update <program> <folder of the newer version's packages> <newer version>
// NGTR_TRY_PAGES=no expects a computer without a web view, where the app starts all the same; otherwise it must draw a page.
// `link` is for an installed app on a computer that never had it, such as CI's: it puts two sessions into the app's usual data
// folder and has the system open a link to each, first with the app closed and then with it open. It ends the app and takes the folder away.
// `changed` is for a copy of a Mac app: it changes one file of the host at a time, and the app mustn't reach its host.
// `meet` is for a Flatpak or a Snap: that what runs in it reaches ~/.neuralgtr/handover, where the two desktop apps meet.
// `handover` runs on GitHub's machines only, as it deletes both apps' data at the end: it puts made-up data into the Electron app, starts both with
// NEURALGTR_HANDOVER=1 and presses the same buttons a user would, by name, through what the system offers screen readers (press/). It says
// no in the Electron app's dialog first, then yes, looks for what came over, and that no key did. It ends both and takes their folders away.
// `update` serves the packages on this computer, signed with NGTR_UPDATE_SIGNING_KEY, for a program built with that key and
// NGTR_UPDATE_FEED=http://127.0.0.1:47391/latest.json. It gives a changed file first, which must be refused.
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const PORT = 47391;
const [what, program, ...more] = process.argv.slice(2);
const data = path.join(mkdtempSync(path.join(os.tmpdir(), "ngtr-try-")), "data");

/** A computer without Node, and without what this script was started with. */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NODE|npm_|NGTR_|NEURALGTR_)/i.test(k)));
if (process.platform !== "win32") env.PATH = "/usr/bin:/bin";

function run(command, args, minutes = 4) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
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
  console.log(`It opened, reached its host and closed in ${((Date.now() - begun) / 1000).toFixed(1)} s. ${said}`);
  for (const line of log.split("\n")) if (/ (Start|Stop): /.test(line)) console.log(line);
}

async function version() {
  const { said } = await run(program, ["--version"]);
  return said.split(" ").pop();
}

/** Where the installed app keeps its data (docs/product/desktop-core.md#packages). */
function usualData(name = "NeuralGTR Native") {
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", name);
  if (process.platform === "win32") return path.join(process.env.APPDATA, name);
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), name);
}

/** As a press on a link does it: the system decides which program that is. */
function press(link) {
  const [command, args] = { darwin: ["/usr/bin/open", [link]], win32: ["rundll32.exe", ["url.dll,FileProtocolHandler", link]] }[process.platform] ?? ["xdg-open", [link]];
  spawn(command, args, { env, stdio: "inherit", detached: true }).unref();
}

function end() {
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/F", "/T", "/IM", path.basename(program)], { stdio: "ignore" });
    // Not this script, whose own command names the program too. On Linux it is started by its name alone.
    else execFileSync("pkill", ["-f", process.platform === "darwin" ? `^${program}` : `^([^ ]*/)?${path.basename(program)}( |$)`], { stdio: "ignore" });
  } catch {
    // It isn't running.
  }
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
  // Nobody uses this copy, so it mustn't be counted (docs/product/analytics.md#app-installs).
  writeFileSync(path.join(folder, "install-count.json"), JSON.stringify({ last: null, off: true, used: false }));
  // The app writes down which session its window shows.
  const kept = path.join(folder, "native-windows.json");
  const shown = () => (existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")).windows?.[0]?.active : undefined);
  try {
    for (const id of ids) {
      press(`neuralgtr-native://session/${id}`);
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
    end();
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

const KEY = "sk-planted-never-to-be-seen";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks again until it is so. `why` says what there was instead. */
async function until(name, so, why = () => "", seconds = 90) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const got = await so();
    if (got) return got;
    if (Date.now() > end) throw new Error(`${name}: not after ${seconds} s.\n${await why()}`);
    await wait(1000);
  }
}

/** What a page of the Electron app answers, through the port it was started with. Only to put the made-up data in. */
async function evaluate(port, expression) {
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = pages.find((p) => p.type === "page" && p.url.startsWith("neuralgtr://app/"));
  if (!page) throw new Error(`It has no page of its own yet, only ${JSON.stringify(pages.map((p) => p.url))}.`);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise((yes, no) => ((socket.onopen = yes), (socket.onerror = () => no(new Error("The page can't be reached.")))));
    const answer = new Promise((r) => (socket.onmessage = (m) => r(JSON.parse(m.data))));
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    const { result } = await Promise.race([answer, wait(15_000).then(() => ({}))]);
    if (!result || result.exceptionDetails) throw new Error(`The page didn't do it: ${JSON.stringify(result)}`);
    return result.result.value;
  } finally {
    socket.close();
  }
}

/** Made-up chats and all the rest, one with a key where the Electron app may keep one. */
function madeUp() {
  const at = 1_760_000_000_000;
  const chat = (i) => ({
    id: `c${i}`,
    title: `Made-up chat ${i}`,
    createdAt: at + i * 60_000,
    updatedAt: at + i * 60_000,
    messages: [
      { id: `c${i}-1`, role: "user", content: `Question ${i} about gardens` },
      { id: `c${i}-2`, role: "assistant", content: `Answer ${i}. Water them early.` },
    ],
  });
  return {
    "neuralgtr.conversations.v1": Array.from({ length: 200 }, (_, i) => chat(i)),
    "neuralgtr.projects.v1": [{ id: "w1", name: "Garden plans", instructions: "Be short", files: [], createdAt: 1 }],
    "neuralgtr.memory.v1": [{ id: "m1", text: "Grows tomatoes", createdAt: 1 }],
    "neuralgtr.settings.v1": { temperature: 0.2, systemPrompt: "Be kind", tips: false, defaults: 2 },
    "neuralgtr.providers.v1": [{ id: "x", kind: "anthropic", key: KEY }],
    "neuralgtr.search-backend.v1": { kind: "brave", key: KEY },
  };
}

/** Which of the words are in a file below the folder, also as Windows and Chromium write text. */
function holds(folder, words) {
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

async function handsOver() {
  // It ends by deleting both apps' data, so it never runs where someone may have some.
  if (process.env.GITHUB_ACTIONS !== "true") throw new Error("This is only for GitHub's machines.");
  const middle = more.indexOf("--");
  const [ours, theirs] = [[program, ...more.slice(0, middle)], more.slice(middle + 1)];
  if (middle < 0 || !theirs.length) throw new Error("It needs both apps, with -- between them.");
  /** A Flatpak keeps its data in a folder of its own. */
  const flatpak = (command) => (path.basename(command[0]) === "flatpak" ? command.at(-1) : null);
  const kept = (command, name) => (flatpak(command) ? path.join(os.homedir(), ".var", "app", flatpak(command), "config", name) : usualData(name));
  const [native, other, meeting] = [kept(ours, "NeuralGTR Native"), kept(theirs, "NeuralGTR"), path.join(os.homedir(), ".neuralgtr")];
  for (const f of [native, other, meeting]) if (existsSync(f)) throw new Error(`${f} is there already. This is for a computer that never had either app.`);
  // Screen readers get the program's own name on Linux.
  const [NATIVE, ELECTRON] = [process.platform === "linux" ? "neuralgtr-native" : "NeuralGTR Native", "NeuralGTR"];
  const presses = path.join(here, "press");
  const helper = { darwin: [path.join(path.dirname(data), "press")], win32: ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(presses, "windows.ps1")] }[process.platform] ?? ["python3", path.join(presses, "linux.py")];
  if (process.platform === "darwin") execFileSync("swiftc", ["-O", path.join(presses, "mac.swift"), "-o", helper[0]], { stdio: "inherit" });
  const screen = (...args) => run(helper[0], [...helper.slice(1), ...args], 1);
  const shows = async (app) => (await screen("read", app)).said;
  const sees = (app, words) => until(`${app} says "${words}"`, async () => (await shows(app)).includes(words), () => shows(app));
  const tap = (app, button, near) => {
    const once = () => screen("press", app, button, ...(near ? [near] : []));
    return until(`${app}: "${button}"`, async () => (await once()).code === 0, () => shows(app));
  };

  /** Answers the system's own question box, and sees it go. */
  const answer = async (button, question) => {
    await tap(ELECTRON, button, question);
    await until(`"${question}" goes after "${button}"`, async () => !(await shows(ELECTRON)).includes(question), () => shows(ELECTRON), 20);
  };

  const children = [];
  const start = (command, args) => {
    const child = spawn(command[0], [...command.slice(1), ...args], { env: { ...env, NEURALGTR_HANDOVER: "1" }, stdio: "inherit", detached: process.platform !== "win32" });
    children.push(child);
    child.flatpak = flatpak(command);
    return child;
  };
  const signal = (child, name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      // It has ended.
    }
  };
  const stop = async (child) => {
    if (child.exitCode !== null || child.signalCode) return;
    const gone = new Promise((r) => child.once("exit", r));
    // What runs in it isn't a child of this.
    if (child.flatpak) await run("flatpak", ["kill", child.flatpak], 1);
    if (process.platform === "win32") execFileSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
    else signal(child, "SIGTERM");
    await Promise.race([gone, wait(20_000)]);
    if (process.platform !== "win32" && child.exitCode === null && !child.signalCode) signal(child, "SIGKILL");
  };

  const shed = path.join(path.dirname(data), "shed");
  mkdirSync(shed);
  mkdirSync(other, { recursive: true });
  // Nobody uses these copies, so they mustn't be counted (docs/product/analytics.md#app-installs).
  for (const f of [native, other]) {
    mkdirSync(f, { recursive: true });
    writeFileSync(path.join(f, "install-count.json"), JSON.stringify({ last: null, off: true, used: false }));
  }
  writeFileSync(path.join(other, "code-projects.json"), JSON.stringify([{ id: "p1", name: "Shed", root: shed, sandbox: true, addedAt: 1 }]));
  try {
    const seed = start(theirs, [`--remote-debugging-port=${PORT}`]);
    const put = `(() => { for (const [k, v] of Object.entries(${JSON.stringify(madeUp())})) localStorage.setItem(k, JSON.stringify(v)); return localStorage.length; })()`;
    let last;
    await until("The made-up data", () => evaluate(PORT, put).catch((e) => ((last = e), null)), () => String(last));
    // Chromium writes it down a little later.
    await wait(8000);
    await stop(seed);
    console.log("The Electron app has made-up data.");

    start(theirs, ["--force-renderer-accessibility"]);
    const chats = start(ours, []);
    await tap(NATIVE, "Copy", "Copy your data");
    await sees(NATIVE, "Confirm it in the other app");
    // Its first start asks this, over everything else.
    await tap(ELECTRON, "Close where should your chats run?");
    await tap(ELECTRON, "Settings");
    await tap(ELECTRON, "Your data");
    const ask = "Copy your data to the native NeuralGTR app?";
    const before = existsSync(path.join(meeting, "handover", "door.json"));

    await tap(ELECTRON, "Copy\u2026", "Copy to the native app");
    await sees(ELECTRON, ask);
    if (before || existsSync(path.join(meeting, "handover", "door.json"))) throw new Error("The way was open before the yes.");
    await answer("Cancel", ask);
    await wait(5000);
    if (existsSync(path.join(meeting, "handover", "door.json"))) throw new Error("The way is open after a no.");
    if (holds(native, ["Made-up chat 1"]).size) throw new Error("Something came over after a no.");
    await sees(NATIVE, "Confirm it in the other app");
    console.log("After a no nothing is sent.");

    await tap(ELECTRON, "Copy\u2026", "Copy to the native app");
    await answer("Copy", ask);
    await until("The end of the copy", async () => /Everything is here\.|Almost everything is here\.|Nothing was copied/.test(await shows(NATIVE)), async () => `${await shows(NATIVE)}\n${await shows(ELECTRON)}\n${existsSync(meeting) ? readdirSync(meeting, { recursive: true }).join("\n") : "(they never met)"}`, 120);
    const said = await shows(NATIVE);
    console.log(said);
    if (said.includes("Nothing was copied")) throw new Error("The copy failed.");
    for (const words of ["chats", "Anthropic", "Search engine"]) if (!said.includes(words)) throw new Error(`The result doesn't say "${words}".`);
    await tap(NATIVE, "Done");
    await sees(NATIVE, "Made-up chat 199");
    await stop(chats);

    const wanted = ["Made-up chat 0", "Question 199 about gardens", "Garden plans", "Grows tomatoes", "Be kind", "Shed"];
    const came = holds(native, [...wanted, KEY]);
    const missing = wanted.filter((w) => !came.has(w));
    if (missing.length) throw new Error(`Not in the native app's data: ${missing.join(", ")}`);
    if (came.has(KEY) || holds(meeting, [KEY]).size) throw new Error("A key came over.");
    if (existsSync(path.join(meeting, "handover", "door.json"))) throw new Error("The way is still open.");
    console.log("After a yes everything is there, and no key.");
  } catch (e) {
    // What was on the screen, for the workflow to keep. There is only made-up data on it.
    const picture = path.join(process.cwd(), "screen.png");
    if (process.platform === "darwin") await run("/usr/sbin/screencapture", ["-x", picture], 1).catch(() => undefined);
    if (process.platform === "win32") await screen("picture", picture).catch(() => undefined);
    if (process.platform === "linux") {
      await run("import", ["-window", "root", picture], 1).catch(() => undefined);
      console.log((await run("xwininfo", ["-root", "-tree"], 1).catch(() => ({ said: "" }))).said);
    }
    for (const f of [native, other]) {
      const log = path.join(f, "logs", "main.log");
      if (existsSync(log)) console.log(`== ${log}\n${readFileSync(log, "utf8").slice(-6000)}`);
    }
    throw e;
  } finally {
    for (const c of children) await stop(c).catch(() => undefined);
    for (const f of [native, other, meeting]) rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

async function changed() {
  const resources = path.join(path.dirname(program), "..", "Resources");
  for (const name of ["host/app-host.js", "host/app-host-chats.cjs", "host/app-host-child.cjs", "web/server.js", "agent-host/host.cjs", "host-files.txt"]) {
    const file = path.join(resources, name);
    const was = readFileSync(file);
    writeFileSync(file, Buffer.concat([was, Buffer.from("\n")]));
    const { code, said } = await run(program, ["--check", "--data", data]);
    const log = path.join(data, "logs", "main.log");
    const all = said + (existsSync(log) ? readFileSync(log, "utf8") : "");
    writeFileSync(file, was);
    rmSync(data, { recursive: true, force: true });
    if (!/isn't the app's own/.test(all)) throw new Error(`Nothing refused a changed ${name} (${code}):\n${all}`);
    console.log(`A changed ${name} is refused.`);
  }
  await starts();
}

/** Serves the packages. `spoil`: with one byte changed. */
function serve(folder, latest, state) {
  const server = http.createServer((req, res) => {
    if (req.url === "/latest.json") return void res.end(latest);
    const file = path.join(folder, path.basename(decodeURIComponent(req.url)));
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-length": statSync(file).size });
    let first = state.spoil;
    createReadStream(file)
      .on("data", (d) => {
        if (first) d[0] ^= 1;
        first = false;
        res.write(d);
      })
      .on("end", () => res.end());
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}

async function updates() {
  const [folder, wanted] = more;
  const before = await version();
  if (before === wanted) throw new Error(`It is ${wanted} already.`);
  const latest = execFileSync(process.execPath, [path.join(here, "release.mjs"), folder, `http://127.0.0.1:${PORT}`, "0"]);
  const state = { spoil: true };
  const server = await serve(folder, latest, state);
  try {
    const bad = await run(program, ["--update", "--data", data]);
    if (bad.code === 0 || (await version()) !== before) throw new Error(`A changed file was installed: ${bad.said}`);
    console.log("A changed file is refused.");
    state.spoil = false;
    const good = await run(program, ["--update", "--data", data], 10);
    if (good.code !== 0) throw new Error(`The update failed: ${good.said}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  // On Windows the installer goes on after the app has ended.
  for (let i = 0; (await version().catch(() => null)) !== wanted; i++) {
    if (i === 180) throw new Error(`It is still ${await version()}, not ${wanted}.`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(`${before} updated itself to ${wanted}.`);
  await starts();
}

try {
  if (what === "start") await starts(program, more);
  else if (what === "update") await updates();
  else if (what === "link") await links();
  else if (what === "changed") await changed();
  else if (what === "meet") await meets();
  else if (what === "handover") await handsOver();
  else throw new Error("Say start, link, changed, meet, handover or update.");
} finally {
  // Something it started may take a moment to let go of its files.
  rmSync(path.dirname(data), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
