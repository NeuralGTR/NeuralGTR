// Ends the engine many times and says how each ended: node ends.mjs <times> <code expected> <longest ms>
import { spawnSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { start, startProxy, wait, program } from "./engine.mjs";
const [times, code, most] = process.argv.slice(2).map(Number);
const proxy = await startProxy((url, s) => s.writeHead(200, { "content-type": "text/html" }).end("<title>x</title>hi"));
const cdb = "C:/Program Files (x86)/Windows Kits/10/Debuggers/" + (process.arch === "arm64" ? "arm64" : "x64") + "/cdb.exe";
console.log("cdb", existsSync(cdb));
const took = []; let bad = 0;
for (let i = 0; i < times; i++) {
  const one = start(proxy); await one.heard("ready"); await one.open("http://site.test/red");
  const from = Date.now(); one.child.stdin.end();
  if (i % 2) one.child.stderr.destroy(); // as when the app is gone
  let ended = await Promise.race([one.ended, wait(3800).then(() => "late")]);
  if (ended === "late" && existsSync(cdb) && code === 0) console.log(spawnSync(cdb, ["-pv", "-p", String(one.child.pid), "-c", "~*k 25;q"], { encoding: "utf8", timeout: 60000 }).stdout?.slice(0, 60000));
  if (ended === "late") ended = await Promise.race([one.ended, wait(15000).then(() => "still there")]);
  const ms = Date.now() - from; took.push(ms);
  if (ended !== code || ms > most) { bad++; console.log(`${i}: ${ended} after ${ms} ms; ${one.errors()}`); if (ended === "still there") one.child.kill("SIGKILL"); }
}
took.sort((a, b) => a - b);
console.log(`${times} ends, ${bad} bad; ms: least ${took[0]}, middle ${took[times >> 1]}, most ${took.at(-1)}`);
process.exit(bad ? 1 : 0);
