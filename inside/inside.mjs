// Side branch only: what is inside every built package, and whether the handover answers without its flag.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, lstatSync, readdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { listPackage, extractFile } from "@electron/asar";
import { evaluate, until, wait } from "../desktop/scripts/app-page.mjs";
const [what, ...args] = process.argv.slice(2);
const NAMES = /app-host|ngtr-native|neuralgtr-native|native-host|own-files|everglass|webkit2gtk|(^|[\\/])app[\\/](crates|packaging|fixtures)/i;
const TEXTS = ["com.neuralgtr.native", "neuralgtr-native", "ngtr-native", "NeuralGTR Native", "app-host", "NEURALGTR_HANDOVER"];
if (what === "files") {
  for (const root of args) {
    const all = readdirSync(root, { recursive: true }).filter((f) => lstatSync(path.join(root, f)).isFile());
    const asar = all.find((f) => f.endsWith("app.asar"));
    const at = path.join(root, asar);
    const inside = listPackage(at, { isPack: false }).map((f) => f.replaceAll("\\", "/"));
    const v = JSON.parse(extractFile(at, "package.json").toString());
    const res = path.dirname(asar);
    console.log(`PACKAGE ${path.basename(root)} ${v.version}: ${all.length} files, ${inside.length} in app.asar`);
    console.log(`  resources: ${readdirSync(path.join(root, res)).join(" ")}`);
    console.log(`  bin: ${readdirSync(path.join(root, res, "bin")).join(" ")}`);
    console.log(`  asar dist: ${inside.filter((f) => /^\/dist\/[^/]+$/.test(f)).join(" ")}`);
    console.log(`  asar top: ${[...new Set(inside.map((f) => f.split("/")[1]))].join(" ")}`);
    console.log(`  NATIVE NAMES: ${[...all, ...inside].filter((f) => NAMES.test(f)).join(" ") || "none"}`);
    for (const t of TEXTS) {
      const hits = [];
      for (const f of all) if (f !== asar && statSync(path.join(root, f)).size < 60e6 && readFileSync(path.join(root, f)).includes(t)) hits.push(f);
      for (const f of inside) {
        let b;
        try { b = extractFile(at, f.slice(1).split("/").join(path.sep)); } catch { continue; }
        if (b.includes?.(t)) hits.push(`asar:${f}`);
      }
      console.log(`  text "${t}": ${hits.join(" ") || "nowhere"}`);
    }
  }
} else {
  const door = path.join(os.homedir(), ".neuralgtr", "handover");
  for (const [name, flag] of [["WITHOUT THE FLAG", null], ["CONTROL, WITH IT", "1"]]) {
    const data = mkdtempSync(path.join(os.tmpdir(), "in-"));
    writeFileSync(path.join(data, "install-count.json"), '{"last":null,"off":true,"used":false}');
    writeFileSync(path.join(data, "stay-outside-applications"), "");
    const port = flag ? 9478 : 9477;
    const env = { ...process.env, ...(flag ? { NEURALGTR_HANDOVER: flag } : {}) };
    const app = spawn(args[0], [`--user-data-dir=${data}`, `--remote-debugging-port=${port}`, "--lang=en-US"], { env, stdio: "ignore", detached: process.platform !== "win32" });
    await until("a page", () => evaluate(port, "document.body.innerText.includes('Where should your chats run?')").catch(() => false));
    const calls = await evaluate(port, `(async () => { const o = {}; for (const c of ["give:state", "give:stop", "give:plan", "give:item", "give:read"${flag ? "" : ', "give:start"'}]) o[c] = await Promise.race([window.neuralgtrDesktop.call(c, {}).then((r) => JSON.stringify(r), (e) => "REFUSED " + e.message), new Promise((r) => setTimeout(() => r("no answer"), 4000))]); return JSON.stringify(o, null, 1); })()`);
    console.log(`${name}: ${calls}`);
    console.log(`${name}: ~/.neuralgtr/handover ${existsSync(door) ? `has [${readdirSync(door)}]` : "isn't there"}`);
    if (process.platform === "win32") execFileSync("taskkill", ["/F", "/T", "/PID", String(app.pid)]);
    else { try { process.kill(-app.pid, "SIGTERM"); } catch {} }
    await wait(5000);
  }
}
