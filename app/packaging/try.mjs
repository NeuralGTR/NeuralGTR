// Tries a packaged app: that it opens its window and reaches its host with nothing but its own files, and takes no other host.
//   node app/packaging/try.mjs start <program> [words before its options...]
//   node app/packaging/try.mjs link <program>
//   node app/packaging/try.mjs changed <program>
//   node app/packaging/try.mjs meet <the package's Node> [words before its options...]
//   node app/packaging/try.mjs update <program> <folder of the newer version's packages> <newer version>
// NGTR_TRY_PAGES=no expects a computer without a web view, where the app starts all the same; otherwise it must draw a page.
// `link` is for an installed app on a computer that never had it, such as CI's: it puts two sessions into the app's usual data
// folder and has the system open a link to each, first with the app closed and then with it open. It ends the app and takes the folder away.
// `changed` is for a copy of a Mac app: it changes one file of the host at a time, and the app mustn't reach its host.
// `meet` is for a Flatpak or a Snap: that what runs in it reaches ~/.neuralgtr/handover, where the two desktop apps meet.
// `update` serves the packages on this computer, signed with NGTR_UPDATE_SIGNING_KEY, for a program built with that key and
// NGTR_UPDATE_FEED=http://127.0.0.1:47391/latest.json. It gives a changed file first, which must be refused.
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
function usualData() {
  const name = "NeuralGTR Native";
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
  else throw new Error("Say start, link, changed, meet or update.");
} finally {
  // Something it started may take a moment to let go of its files.
  rmSync(path.dirname(data), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
