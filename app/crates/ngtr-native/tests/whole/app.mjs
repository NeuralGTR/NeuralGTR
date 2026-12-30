// Starts the whole app without a screen (examples/whole.rs) with a home folder of its own, and uses it a step at a time.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { family } from "../../../../browser/test/system.mjs";

const root = path.resolve(import.meta.dirname, "../../../../..");
const program = path.join(root, `app/target/debug/examples/whole${process.platform === "win32" ? ".exe" : ""}`);

/** Every program that `pid` started, and those that they did, as rows of { pid, rss (KB), cpu (%), command }. */
export function below(pid) {
  const run = (program, ...args) => execFileSync(program, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  // Windows has no `ps`, and doesn't say how busy a program is without measuring it: 0 there.
  const list = process.platform === "win32"
    ? run("powershell", "-NoProfile", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int]($_.WorkingSetSize / 1KB)) 0 $([long]$_.CreationDate.Ticks) $($_.CommandLine)" }')
    : run("ps", "-axo", "pid=,ppid=,rss=,%cpu=,command=").replace(/^(\s*\d+\s+\d+\s+\d+\s+[\d.,]+)/gm, "$1 0");
  const all = list.split(/\r?\n/).map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map(([, pid, parent, rss, cpu, born, command]) => ({ pid: +pid, parent: +parent, born: +born, rss: +rss, cpu: Number(cpu.replace(",", ".")), command }));
  return family(all, pid);
}

export function startApp({ home = fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-whole-")), env = {} } = {}) {
  const data = path.join(home, "data");
  fs.mkdirSync(data, { recursive: true });
  const keep = ["TMPDIR", "TEMP", "TMP", "LANG", "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "ProgramFiles", "ProgramData"].filter((n) => process.env[n]).map((n) => [n, process.env[n]]);
  const child = spawn(program, [process.execPath, path.join(root, "desktop/dist/app-host.js"), data], {
    cwd: home,
    env: { ...Object.fromEntries(keep), PATH: process.env.PATH, HOME: home, USERPROFILE: home, SHELL: "/bin/sh", APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local"), NGTR_WHOLE: "1", ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "", errors = "";
  const waiting = [];
  child.stderr.on("data", (d) => (errors += d));
  child.stdout.on("data", (d) => {
    out += d;
    for (let m; (m = /^(ok|no: .*)\n/m.exec(out)); ) {
      const said = out.slice(0, m.index).trimEnd();
      out = out.slice(m.index + m[0].length);
      const next = waiting.shift();
      if (m[1] === "ok") next?.done(said);
      else next?.failed(new Error(`${next.line}: ${m[1].slice(4)}`));
    }
  });
  // Its last words are the steps' answer from then on, as nobody else would give one.
  let gone;
  child.stdin.on("error", () => {});
  const ended = new Promise((done) =>
    child.on("close", (code, signal) => {
      gone = new Error(`The app ended (${code ?? signal}): ${errors.slice(-2000)}`);
      for (const w of waiting.splice(0)) w.failed(gone);
      done(code);
    }));
  const step = (line) => new Promise((done, failed) => {
    if (gone) return failed(gone);
    waiting.push({ line, done, failed });
    child.stdin.write(`${line.replaceAll("\n", "\\n")}\n`);
  });
  /** Says what there is instead when it never comes: the screen as text, and the app's programs. */
  const waited = (line) => step(line).catch(async (e) => {
    const [look, its] = await Promise.all([step("/look").catch(String), below(child.pid)]);
    throw new Error(`${e.message}\n${look}\n${its.map((p) => `${p.pid} ${p.command.slice(0, 200)}`).join("\n")}`);
  });
  const app = {
    home, data, child, ended, step,
    errors: () => errors,
    /** Several steps, one a line. */
    async do(lines) {
      for (const l of lines.split("\n").map((l) => l.trim()).filter(Boolean)) await step(l);
    },
    look: () => step("/look"),
    until: (what) => waited(`/until ${what}`),
    gone: (what) => waited(`/gone ${what}`),
    /** Once it is there and can be pressed: a button is off while the app does what was asked before, as adding a folder. */
    async press(what, ms = 30_000) {
      await waited(`/until ${what}`);
      for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 50))) {
        try {
          return await step(`click ${what}`);
        } catch (e) {
          if (Date.now() > end || !e.message.endsWith("is disabled.")) throw e;
        }
      }
    },
    /** Answers the system's dialog for files or a folder, once it is there. */
    async pick(file, ms = 10_000) {
      for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 100))) {
        try {
          return await step(`files ${file}`);
        } catch (e) {
          if (Date.now() > end || !e.message.includes("isn't asking for files")) throw e;
        }
      }
    },
    /** Waits until the screen as text has this, `ms` at most. */
    async sees(what, ms = 20_000) {
      for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 100))) {
        const look = await step("/look");
        if (what instanceof RegExp ? what.test(look) : look.includes(what)) return look;
        if (Date.now() > end) throw new Error(`Never seen: ${what}\n${look}`);
      }
    },
    processes: () => below(child.pid),
    async quit() {
      const its = below(child.pid);
      const said = await step("/quit");
      await ended;
      await new Promise((r) => setTimeout(r, 1500));
      const alive = its.filter((p) => { try { process.kill(p.pid, 0); return true; } catch { return false; } });
      return { said, left: alive };
    },
  };
  return app;
}
