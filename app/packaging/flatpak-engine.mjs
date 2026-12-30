// A trial for GitHub's machines: that nothing of the browser engine stays when the Flatpak that started it is killed, not even a page that is
// held and so ends for nobody but the system (docs/product/desktop-core.md#starting-the-engine-from-a-sandbox). The engine has to be in /opt.
//   node app/packaging/flatpak-engine.mjs            on the computer itself
// It starts itself again in the Flatpak, with the Flatpak's own Node, and there the engine as the app does.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";

import { start, startProxy, until } from "../browser/test/engine.mjs";
import { processes, withPages } from "../browser/test/system.mjs";

const APP = "com.neuralgtr.NeuralGTR";
const ENGINE = "/opt/neuralgtr-desktop-browser/ngtr-browser/";
const me = import.meta.filename;

if (existsSync("/.flatpak-info")) {
  const own = ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"].filter((n) => process.env[n]).map((n) => `${n}=${process.env[n]}`);
  const proxy = await startProxy((_, s) => s.writeHead(200, { "content-type": "text/html" }).end("<title>here</title>"));
  // As `outside` in crates/ngtr-system/src/locked.rs.
  const engine = start(proxy, { at: `${ENGINE}ngtr-engine-starter`, inside: ["/usr/bin/env", ...own, "/usr/bin/flatpak-spawn", "--host", "--watch-bus"] });
  await engine.open("http://site.test/");
  console.log("open");
  await engine.ended;
  throw new Error("The engine ended by itself.");
}

const all = () => execFileSync("ps", ["-ww", "-eo", "pid=,stat=,args="]).toString().split("\n").map((l) => /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(l)).filter(Boolean).map(([, pid, state, args]) => ({ pid: Number(pid), state, args }));
const left = () => all().filter((p) => p.args.startsWith(ENGINE));
const told = () => left().map((p) => `${p.pid} ${p.state} ${p.args.slice(0, 160)}`).join("\n");

if (left().length) throw new Error(`The engine runs already:\n${told()}`);
const node = "/app/lib/neuralgtr-desktop/resources/bin/node";
const app = spawn("flatpak", ["run", `--command=${node}`, APP, me], { stdio: ["ignore", "pipe", "inherit"] });
let said = "";
app.stdout.on("data", (d) => (said += d));
const gone = new Promise((done) => app.on("exit", done));
try {
  await until("a page of the engine in the Flatpak", () => said.includes("open"), 60_000);
  const starter = left().find((p) => p.args.startsWith(`${ENGINE}ngtr-engine-starter`));
  // All that can have a page, as Chromium keeps one ready besides.
  const pages = starter ? withPages(processes(starter.pid)).map((p) => p.pid) : [];
  if (!pages.length) throw new Error(`No process has the page:\n${told()}`);
  // As the engine holds one that is too loud (browser/src/hold.rs).
  for (const pid of pages) process.kill(pid, "SIGSTOP");
  await until("the held page", () => all().filter((p) => pages.includes(p.pid) && p.state.startsWith("T")).length === pages.length);
  const its = all().filter((p) => p.args === `${node} ${me}`);
  if (its.length !== 1) throw new Error(`${its.length} programs are the app.`);
  process.kill(its[0].pid, "SIGKILL");
  await gone;
  // It has 6 seconds to end by itself.
  await until("the end of all of the engine", () => !left().length, 20_000);
} catch (e) {
  console.error(told());
  // A held one would stay for ever.
  for (const p of left()) process.kill(p.pid, "SIGKILL");
  app.kill("SIGKILL");
  throw e;
}
console.log("The app was killed, and nothing of the engine is left, the held page neither.");
