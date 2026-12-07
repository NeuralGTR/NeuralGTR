/**
 * `ngtr`'s upkeep (docs/product/desktop.md#ngtr-for-scripts): how it was installed and how to upgrade or remove it,
 * where it keeps things, and the control files that let `ngtr reload` and `ngtr debug heap-dump` reach a running
 * `ngtr` (each full-screen or plain `ngtr` registers itself in `<state>/run/<pid>.json` and watches `<pid>.cmd`).
 */

import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";

import { cpuProfile } from "@/lib/agent/node/diagnostics";

export const PACKAGE = "@neuralgtr/ngtr";

/**
 * How this `ngtr` came to be: Homebrew's formula (the npm package inside `Cellar/ngtr`, docs/product/desktop.md#homebrew),
 * the npm package, inside the desktop app, or built from a checkout (`npm run cli`). Each upgrades its own way.
 */
export type Install = "homebrew" | "npm" | "app" | "source";

export function installKind(script: string): Install {
  const p = script.split(path.sep).join("/");
  if (/\/Cellar\/ngtr\/[^/]+\/libexec\//.test(p)) return "homebrew";
  if (p.includes(`/node_modules/${PACKAGE}/`)) return "npm";
  if (/\.app\/Contents\/Resources\/|\/resources\/(app|bin|cli)\//i.test(p)) return "app";
  return "source";
}

/** A newer version than `current` ("v0.1.0" or "0.1.0"), comparing major.minor.patch. */
export function newer(latest: string, current: string): boolean {
  const parts = (v: string) => v.replace(/^v/, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  const [a, b] = [parts(latest), parts(current)];
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";

function latestVersion(): Promise<string | null> {
  return new Promise((resolve) => execFile(npm, ["view", PACKAGE, "version"], { timeout: 20_000, shell: process.platform === "win32" }, (err, out) => resolve(err ? null : out.trim() || null)));
}

const run = (args: string[]) =>
  new Promise<number>((resolve) => spawn(npm, args, { stdio: "inherit", shell: process.platform === "win32" }).on("exit", (code) => resolve(code ?? 1)).on("error", () => resolve(1)));

/** `ngtr upgrade [--check]`: the npm package upgrades itself; Homebrew, the app and a checkout say what to do instead. */
export async function upgrade(version: string, script: string, check: boolean): Promise<number> {
  const kind = installKind(script);
  if (kind === "homebrew") {
    process.stdout.write("This ngtr was installed with Homebrew: upgrade it with brew upgrade ngtr.\n");
    return 0;
  }
  if (kind === "app") {
    process.stdout.write("This ngtr comes with the NeuralGTR app: it updates with the app (NeuralGTR → Check for Updates).\n");
    return 0;
  }
  if (kind === "source") {
    process.stdout.write(`This ngtr was built from a checkout (${script}). Upgrade it with: git pull && cd desktop && npm run cli\n`);
    return 0;
  }
  const latest = await latestVersion();
  if (!latest) {
    process.stderr.write(`ngtr: couldn't ask npm for the newest ${PACKAGE} (offline, or npm isn't on PATH).\n`);
    return 1;
  }
  if (!newer(latest, version)) {
    process.stdout.write(`ngtr ${version} is the newest.\n`);
    return 0;
  }
  if (check) {
    process.stdout.write(`ngtr ${latest} is out (you have ${version}). Run ngtr upgrade.\n`);
    return 0;
  }
  process.stdout.write(`Upgrading ngtr ${version} → ${latest}…\n`);
  return run(["install", "-g", `${PACKAGE}@${latest}`]);
}

/**
 * `ngtr uninstall [--purge] [--yes]`: removes the npm package (the app and a checkout say how instead). `--purge` also
 * deletes ngtr's own folder (its saved sessions, checkpoints and approvals) after asking, or at once with `--yes`.
 */
export async function uninstall(script: string, stateDir: string, opts: { purge: boolean; yes: boolean; confirm: (q: string) => Promise<boolean> }): Promise<number> {
  const kind = installKind(script);
  if (opts.purge) {
    if (!existsSync(stateDir)) process.stdout.write(`Nothing to delete at ${stateDir}.\n`);
    else if (opts.yes || (await opts.confirm(`Delete ${stateDir}? Its saved sessions, checkpoints and approvals go too; this can't be undone. [y/N] `))) {
      rmSync(stateDir, { recursive: true, force: true });
      process.stdout.write(`Deleted ${stateDir}.\n`);
    } else {
      process.stdout.write("Kept it.\n");
      return 1;
    }
  }
  if (kind === "homebrew") {
    process.stdout.write("This ngtr was installed with Homebrew: remove it with brew uninstall ngtr.\n");
    return 0;
  }
  if (kind === "app") {
    process.stdout.write("This ngtr comes with the NeuralGTR app: it goes when the app is removed.\n");
    return 0;
  }
  if (kind === "source") {
    process.stdout.write(`This ngtr was built from a checkout: run npm unlink -g neuralgtr-desktop (if you linked it), or delete ${script}.\n`);
    return 0;
  }
  return run(["uninstall", "-g", PACKAGE]);
}

// ---------- paths ----------

export interface Paths {
  state: string;
  sessions: string;
  run: string;
  /** Your own skills, commands, plugins, hooks and AGENTS.md for every project. */
  user: string;
  /** This project's. */
  project: string;
  script: string;
}

export const paths = (state: string, root: string, script: string): Paths => ({
  state,
  sessions: path.join(state, "sessions"),
  run: path.join(state, "run"),
  user: path.join(os.homedir(), ".neuralgtr"),
  project: path.join(root, ".neuralgtr"),
  script,
});

// ---------- control of a running ngtr ----------

export interface Running {
  pid: number;
  project: string;
  root: string;
  started: number;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The `ngtr` processes running now (their entries; stale ones from a crash are removed). */
export function runningList(runDir: string): Running[] {
  const out: Running[] = [];
  for (const f of existsSync(runDir) ? readdirSync(runDir) : []) {
    if (!f.endsWith(".json")) continue;
    const file = path.join(runDir, f);
    try {
      const r = JSON.parse(readFileSync(file, "utf8")) as Running;
      if (alive(r.pid)) out.push(r);
      else rmSync(file, { force: true });
    } catch {
      rmSync(file, { force: true });
    }
  }
  return out;
}

export type ControlCommand = "reload" | "heap-dump" | "state" | "cpu-profile";

/**
 * Asks running `ngtr`s to do something: all of them, or the one with `pid`. Returns which were asked. `arg`: for
 * `state`, "titles" to include session titles; for `cpu-profile`, how many milliseconds.
 */
export function sendControl(runDir: string, command: ControlCommand, pid?: number, arg = ""): Running[] {
  const targets = runningList(runDir).filter((r) => pid === undefined || r.pid === pid);
  for (const r of targets) writeFileSync(path.join(runDir, `${r.pid}.cmd`), `${command}\n${Date.now()}\n${arg}\n`, { mode: 0o600 });
  return targets;
}

/**
 * Registers this process and watches its control file until `stop()`. `reload` arrives as a call to `on`; a heap dump
 * or CPU profile is written here and its path handed back in the answer file `<pid>.out`, and `state` answers with
 * the host's state as JSON there (docs/operations/troubleshooting.md).
 */
export function registerRunning(
  runDir: string,
  me: Omit<Running, "pid" | "started">,
  on: { reload: () => void; state?: (titles: boolean) => unknown },
): () => void {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  const entry = path.join(runDir, `${process.pid}.json`);
  const cmd = path.join(runDir, `${process.pid}.cmd`);
  writeFileSync(entry, JSON.stringify({ pid: process.pid, started: Date.now(), ...me }), { mode: 0o600 });
  const check = () => {
    let text: string;
    try {
      text = readFileSync(cmd, "utf8");
      unlinkSync(cmd);
    } catch {
      return;
    }
    const [command, , arg = ""] = text.split("\n");
    const answer = (s: string) => writeFileSync(path.join(runDir, `${process.pid}.out`), s, { mode: 0o600 });
    if (command === "reload") on.reload();
    else if (command === "heap-dump") answer(v8.writeHeapSnapshot(path.join(runDir, `ngtr-${process.pid}-${Date.now()}.heapsnapshot`)));
    else if (command === "state") answer(JSON.stringify(on.state?.(arg === "titles") ?? null));
    else if (command === "cpu-profile")
      void cpuProfile(Number(arg) || 10_000).then((json) => {
        const file = path.join(runDir, `ngtr-${process.pid}-${Date.now()}.cpuprofile`);
        writeFileSync(file, json, { mode: 0o600 });
        answer(file);
      });
  };
  // Polled rather than watched: `watchFile` takes its first look a moment after it starts, so a command written in
  // that moment counts as already there and is never seen as a change. Unref'd so it never keeps ngtr running.
  const timer = setInterval(check, 1000);
  timer.unref();
  const stop = () => {
    clearInterval(timer);
    rmSync(entry, { force: true });
    rmSync(cmd, { force: true });
  };
  process.once("exit", stop);
  return stop;
}

/** Waits for a running `ngtr`'s answer file (`heap-dump`), up to `ms`. */
export async function awaitAnswer(runDir: string, pid: number, ms: number): Promise<string | null> {
  const file = path.join(runDir, `${pid}.out`);
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (existsSync(file)) {
      const text = readFileSync(file, "utf8").trim();
      rmSync(file, { force: true });
      return text;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}
