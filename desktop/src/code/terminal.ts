/**
 * The terminal in NeuralGTR Code (docs/product/code.md#terminal): one shell per project that the user types
 * into and the agent can read (its `read_terminal` tool). It runs in the same sandbox as the agent's commands
 * (`seatbeltProfile`, `bwrapArgs`, the Windows helper; `commandEnv`), so it writes only inside the project and temp
 * folders and reaches the network only when the project allows it.
 *
 * Normally the shell runs in a real terminal owned by the terminal service (`ngtr-terminal`, terminal-service.ts):
 * a PTY (ConPTY on Windows) whose screen the service keeps, so full-screen programs work and the shell survives the
 * app quitting. The shell prints two marks the service reads: OSC 133;D with the exit code when the prompt comes
 * back, and OSC 7 with its folder.
 *
 * Without the service binary (a build made without it) macOS and Linux fall back to the line terminal below (class
 * `Terminal`): bash with its input and output in files of a private folder (`terminalDir`). Each line goes through a
 * FIFO the shell reads with `read` and runs with `eval`; around it the shell writes markers with the exit code and
 * folder. While a command runs, typed lines go to its stdin (a second FIFO). Full-screen programs don't work there.
 */

import { appendFileSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from "node:fs";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// eslint-disable-next-line no-restricted-syntax -- for macOS and Linux only (Windows has the terminal service)
import { execFileSync, spawn } from "../start.js";
import { onHost } from "./host-command.js";
import { ToolError, commandEnv } from "./rules.js";
import { connectService, terminalServiceAvailable, terminalServiceRuns, type ServiceClient, type ServiceEvent, type ServiceScreen, type ServiceSnapshot } from "./terminal-service.js";
import { commandPolicy, sandboxArgv, sandboxed, type Project, type ToolResult } from "./tools.js";

/** Marks around a command: RS + RS when it starts, RS code US folder RS when it ends. Written by the shell's loop only. */
const RS = "\x1e";
const US = "\x1f";

/**
 * The shell's loop; `$1` is the terminal's folder. It opens its own FIFOs read-write, so it never sees an end of
 * input while the app is closed. `trap : INT` lets Ctrl+C stop the running command without ending the shell (a trap,
 * unlike an ignored signal, isn't passed on to the commands). A read cut short by a signal is retried.
 */
export const SHELL_LOOP = [
  'exec 3<>"$1/cmd" 0<>"$1/in" >>"$1/out" 2>&1',
  "trap : INT",
  "export PAGER=cat GIT_PAGER=cat",
  `printf '${RS}0${US}%s${RS}' "$PWD"`,
  "while :; do",
  "  IFS= read -r -u 3 __ngtr_line; __ngtr_r=$?",
  '  if [ "$__ngtr_r" -ne 0 ]; then [ "$__ngtr_r" -gt 128 ] && continue; break; fi',
  `  printf '${RS}+${RS}$ %s\\n' "$__ngtr_line"`,
  '  eval "$__ngtr_line"',
  `  printf '${RS}%s${US}%s${RS}' "$?" "$PWD"`,
  "done",
].join("\n");

export type Mark = { code: number; cwd: string } | { start: true };

/** Splits shell output into text and command markers; an unfinished marker stays in `rest`. */
export function parseOutput(chunk: string): { text: string; marks: Mark[]; rest: string } {
  let text = "";
  const marks: Mark[] = [];
  let i = 0;
  while (i < chunk.length) {
    const start = chunk.indexOf(RS, i);
    if (start < 0) {
      text += chunk.slice(i);
      return { text, marks, rest: "" };
    }
    text += chunk.slice(i, start);
    const end = chunk.indexOf(RS, start + 1);
    if (end < 0) return { text, marks, rest: chunk.slice(start) };
    const body = chunk.slice(start + 1, end);
    const sep = body.indexOf(US);
    if (body === "+") marks.push({ start: true });
    else if (sep > 0) marks.push({ code: Number(body.slice(0, sep)) || 0, cwd: body.slice(sep + 1) });
    i = end + 1;
  }
  return { text, marks, rest: "" };
}

export interface TerminalState {
  output: string;
  cwd: string;
  /** A command is running (typed lines go to its input). */
  busy: boolean;
  /** The shell is running; false after `exit` or Stop. */
  alive: boolean;
  /** Exit code of the last command. */
  code: number | null;
  /** A full-screen program's screen (the service's terminals only), else null. */
  screen?: ServiceScreen | null;
}

const MAX_OUTPUT = 200_000;
const MAX_LINE = 10_000;
/** The log is emptied past this, after it is read (the shell appends, so it goes on at the start). */
const MAX_LOG = 4_000_000;
const POLL_MS = 100;

/** Where one project's terminal keeps its FIFOs, log and pid: a folder only this user can open, in the temp folder. */
export function terminalDir(projectId: string): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  return path.join(os.tmpdir(), `neuralgtr-terminals-${uid}`, projectId.replace(/[^\w-]/g, "_").slice(0, 80));
}

interface Meta {
  pid: number;
  network: boolean;
}

/** The shell's pid, when the folder has one that is still that shell (its command line names the folder). */
function liveShell(dir: string): Meta | null {
  let meta: Meta;
  try {
    meta = JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) as Meta;
    if (!Number.isInteger(meta.pid) || meta.pid <= 1) return null;
    process.kill(meta.pid, 0);
  } catch {
    return null;
  }
  // A pid can be reused after the shell ended: only one whose command line names this folder is ours.
  try {
    return execFileSync("ps", ["-p", String(meta.pid), "-o", "command="], { encoding: "utf8" }).includes(dir) ? meta : null;
  } catch {
    return null;
  }
}

/**
 * Writes a line to one of the shell's FIFOs. Opened without blocking: with the shell gone there is no reader, and a
 * plain open would hang the main process.
 */
function toFifo(file: string, text: string): void {
  let fd: number;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_NONBLOCK);
  } catch {
    throw new ToolError("The terminal has ended. Start a new one.");
  }
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** One shell, started here or found running from an earlier launch. `onChange` gets each new piece of output and the state after it. */
export class Terminal {
  private pending = "";
  private offset = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticks = 0;
  state: TerminalState;

  private constructor(
    private dir: string,
    private pid: number,
    readonly network: boolean,
    cwd: string,
    private onChange: (added: string, s: TerminalState) => void,
  ) {
    this.state = { output: "", cwd, busy: true, alive: true, code: null };
  }

  /** Starts a shell in `opts.cwd` with its files in `dir` (made fresh). */
  static start(cmd: string, args: string[], opts: { cwd: string; env: Record<string, string>; dir: string; network: boolean }, onChange: (added: string, s: TerminalState) => void): Terminal {
    rmSync(opts.dir, { recursive: true, force: true });
    mkdirSync(path.dirname(opts.dir), { recursive: true, mode: 0o700 });
    mkdirSync(opts.dir, { mode: 0o700 });
    execFileSync("mkfifo", ["-m", "600", path.join(opts.dir, "cmd"), path.join(opts.dir, "in")]);
    writeFileSync(path.join(opts.dir, "out"), "", { mode: 0o600 });
    const [c, a, env] = onHost(cmd, [...args, "/bin/bash", "--noprofile", "--norc", "-c", SHELL_LOOP, "ngtr-terminal", opts.dir], opts.cwd, opts.env);
    const child = spawn(c, a, {
      cwd: opts.cwd,
      env,
      detached: true,
      stdio: "ignore",
    });
    if (!child.pid) throw new ToolError("The terminal couldn't start.");
    child.unref();
    writeFileSync(path.join(opts.dir, "meta.json"), JSON.stringify({ pid: child.pid, network: opts.network } satisfies Meta), { mode: 0o600 });
    const t = new Terminal(opts.dir, child.pid, opts.network, opts.cwd, onChange);
    t.poll();
    return t;
  }

  /** The shell an earlier launch left running in `dir`, with its recent output; null when there is none. */
  static attach(dir: string, onChange: (added: string, s: TerminalState) => void): Terminal | null {
    const meta = liveShell(dir);
    if (!meta) return null;
    const t = new Terminal(dir, meta.pid, meta.network, "", onChange);
    // Only the log's tail: what the panel would have kept.
    try {
      t.offset = Math.max(0, statSync(path.join(dir, "out")).size - MAX_OUTPUT);
    } catch {
      return null;
    }
    t.state.busy = false;
    t.poll();
    return t;
  }

  private poll() {
    this.read();
    this.timer = setInterval(() => this.read(), POLL_MS);
    this.timer.unref();
  }

  private read() {
    if (!this.state.alive) return;
    const out = path.join(this.dir, "out");
    let size: number;
    try {
      size = statSync(out).size;
    } catch {
      return this.end("\n[shell ended]\n");
    }
    if (size < this.offset) this.offset = 0;
    if (size > this.offset) {
      const fd = openSync(out, "r");
      try {
        const buf = Buffer.alloc(Math.min(size - this.offset, 8_000_000));
        const n = readSync(fd, buf, 0, buf.length, this.offset);
        this.offset += n;
        this.take(buf.subarray(0, n).toString("utf8"));
      } finally {
        closeSync(fd);
      }
      if (this.offset > MAX_LOG) {
        truncateSync(out, 0);
        this.offset = 0;
      }
    }
    // Whether the shell is still there, about once a second.
    if (++this.ticks % 10 === 0) {
      try {
        process.kill(this.pid, 0);
      } catch {
        this.end("\n[shell ended]\n");
      }
    }
  }

  private take(data: string) {
    const { text, marks, rest } = parseOutput(this.pending + data);
    this.pending = rest;
    this.append(text);
    for (const m of marks) {
      if ("start" in m) this.state.busy = true;
      else Object.assign(this.state, { busy: false, cwd: m.cwd, code: m.code });
    }
    if (text || marks.length) this.onChange(text, this.state);
  }

  private append(text: string) {
    this.state.output += text;
    if (this.state.output.length > MAX_OUTPUT) this.state.output = this.state.output.slice(-MAX_OUTPUT);
  }

  private end(note: string) {
    if (!this.state.alive) return;
    this.detach();
    this.append(note);
    Object.assign(this.state, { alive: false, busy: false });
    this.onChange(note, this.state);
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** A typed line: a new command when idle, the running command's input when busy. */
  input(line: string): void {
    if (!this.state.alive) throw new ToolError("The terminal has ended. Start a new one.");
    if (line.length > MAX_LINE) throw new ToolError("That line is too long.");
    const clean = line.replace(/\r?\n/g, " ");
    if (this.state.busy) {
      // Shown like a terminal would echo it, then given to the program.
      appendFileSync(path.join(this.dir, "out"), `${clean}\n`);
      toFifo(path.join(this.dir, "in"), `${clean}\n`);
      return;
    }
    toFifo(path.join(this.dir, "cmd"), `${clean}\n`);
    this.state.busy = true;
  }

  /** Ctrl+C: interrupts the running command; the shell stays. */
  interrupt(): void {
    if (!this.state.alive || !this.state.busy) return;
    this.signal("SIGINT");
  }

  clear(): void {
    this.state.output = "";
  }

  /** Ends the shell (Close in the panel, the project removed, the sandbox switched). */
  stop(): void {
    if (!this.state.alive) return;
    this.signal("SIGTERM");
    const pid = this.pid;
    setTimeout(() => {
      try {
        process.kill(pid, 0);
        this.signal("SIGKILL");
      } catch {
        // gone
      }
      this.end("\n[shell ended]\n");
    }, 2000).unref();
  }

  /** Stops reading; the shell keeps running for the next launch. */
  detach(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private signal(sig: NodeJS.Signals) {
    try {
      process.kill(-this.pid, sig);
    } catch {
      try {
        process.kill(this.pid, sig);
      } catch {
        // gone
      }
    }
  }
}

// ---------- a terminal in the service ----------

/** Escapes and odd characters a typed key may carry are fine; only the size is limited. */
const MAX_KEYS = 10_000;

/** A shell in the terminal service: the same face as `Terminal`, the work done by the service. */
class ServiceTerminal {
  readonly pty = true;
  state: TerminalState;
  readonly network: boolean;

  constructor(
    private id: string,
    private client: () => Promise<ServiceClient>,
    snap: ServiceSnapshot,
    private onChange: (added: string, s: TerminalState) => void,
  ) {
    this.network = snap.state.network;
    this.state = { output: snap.history.slice(-MAX_OUTPUT), cwd: snap.state.cwd, busy: snap.state.busy, alive: snap.state.alive, code: snap.state.code, screen: snap.state.alt ? snap.screen : null };
  }

  take(e: ServiceEvent) {
    const added = e.ev === "output" ? e.data : "";
    this.state.output = (this.state.output + added).slice(-MAX_OUTPUT);
    Object.assign(this.state, { busy: e.state.busy, alive: e.state.alive, cwd: e.state.cwd, code: e.state.code, screen: e.state.alt && e.ev === "output" ? (e.screen ?? null) : null });
    this.onChange(added, this.state);
  }

  private async call(op: string, args: Record<string, unknown> = {}) {
    await (await this.client()).call(op, { id: this.id, ...args });
  }

  /** A typed line, ended with Enter: the shell echoes it, so nothing is added here. */
  async input(line: string): Promise<void> {
    if (line.length > MAX_LINE) throw new ToolError("That line is too long.");
    await this.call("input", { data: `${line.replace(/\r?\n/g, " ")}\r` });
  }

  /** Keys as the terminal sends them (a full-screen program's input). */
  async keys(data: string): Promise<void> {
    if (data.length > MAX_KEYS) throw new ToolError("That's too much input at once.");
    await this.call("input", { data });
  }

  async resize(cols: number, rows: number): Promise<void> {
    await this.call("resize", { cols: Math.round(cols), rows: Math.round(rows) });
  }

  async interrupt(): Promise<void> {
    if (this.state.alive) await this.call("interrupt");
  }

  async clear(): Promise<void> {
    this.state.output = "";
    await this.call("clear");
  }

  async stop(): Promise<void> {
    await this.call("close");
    Object.assign(this.state, { alive: false, busy: false, screen: null });
  }

  detach(): void {
    // The connection is shared; closing it is detachAllTerminals' job.
  }
}

let service: Promise<ServiceClient> | null = null;
const inService = new Map<string, ServiceTerminal>();

/** The service connection, made once and again after it drops (the service restarted). */
function client(): Promise<ServiceClient> {
  service ??= connectService(
    (e) => inService.get(e.id)?.take(e),
    () => {
      // Followed terminals are forgotten with the connection; the next use attaches again.
      service = null;
      inService.clear();
    },
  ).catch((e: unknown) => {
    service = null;
    throw e;
  });
  return service;
}

/**
 * How the shell in a real terminal starts: bash on macOS and Linux, PowerShell on Windows, each set up to print the
 * marks the service reads (the exit code with the prompt, and the folder).
 */
export function ptyShell(platform: NodeJS.Platform, env: Record<string, string>): { argv: string[]; env: Record<string, string> } {
  if (platform === "win32") {
    const prompt =
      "function prompt { $ok = $?; $c = if ($global:LASTEXITCODE) { $global:LASTEXITCODE } elseif ($ok) { 0 } else { 1 }; $global:LASTEXITCODE = 0; " +
      "$p = $PWD.ProviderPath; \"$([char]27)]133;D;$c$([char]7)$([char]27)]7;file://localhost/$($p -replace '\\\\','/')$([char]7)PS $p> \" }";
    const ps = path.win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    return { argv: [ps, "-NoLogo", "-NoProfile", "-NoExit", "-Command", prompt], env };
  }
  return {
    argv: ["/bin/bash", "--noprofile", "--norc", "-i"],
    env: {
      // An app opened from the Dock or a menu may have no language set, and bash then breaks up letters beyond ASCII.
      ...(env.LANG || env.LC_ALL ? {} : { LC_CTYPE: platform === "darwin" ? "UTF-8" : "C.UTF-8" }),
      ...env,
      TERM: "xterm-256color",
      PS1: "\\w \\$ ",
      PROMPT_COMMAND: 'printf "\\033]133;D;%s\\007\\033]7;file://localhost%s\\007" "$?" "$PWD"',
      // macOS's bash otherwise opens with a note about zsh.
      BASH_SILENCE_DEPRECATION_WARNING: "1",
    },
  };
}

// ---------- one terminal per project ----------


export interface TerminalProject extends Project {
  id: string;
}

/** The line terminals this launch has (the fallback without the service); the service's are in `inService`. */
const terminals = new Map<string, Terminal>();
let emit: (projectId: string, added: string, s: TerminalState) => void = () => undefined;

/** Where terminal output goes (every app window); set once by host.ts. */
export function setTerminalEmitter(fn: typeof emit): void {
  emit = fn;
}

type AnyTerminal = Terminal | ServiceTerminal;

/** The service's terminal for a project, attaching to it when this connection doesn't follow it yet. */
async function inServiceTerminal(id: string): Promise<ServiceTerminal | null> {
  const t = inService.get(id);
  if (t) return t;
  // Looking for a terminal never starts the service: without one running there is none.
  if (!service && !terminalServiceRuns()) return null;
  const c = await client();
  const snap = await c.call<ServiceSnapshot | null>("attach", { id });
  if (!snap) return null;
  const term = inService.get(id) ?? new ServiceTerminal(id, client, snap, (added, s) => emit(id, added, s));
  inService.set(id, term);
  return term;
}

/** The project's terminal: the one this launch has, else one still running from an earlier launch. */
async function found(id: string): Promise<AnyTerminal | null> {
  if (terminalServiceAvailable()) {
    // A service file left by a service that is gone: fall back to what this launch has.
    const t = await inServiceTerminal(id).catch(() => null);
    if (t) return t;
  }
  const t = terminals.get(id);
  if (t?.state.alive) return t;
  const back = existsSync(terminalDir(id)) ? Terminal.attach(terminalDir(id), (added, s) => emit(id, added, s)) : null;
  if (back) terminals.set(id, back);
  return back;
}

/** What the page gets: the state, the network setting the shell started with, and whether it is a real terminal. */
const snapshot = (t: AnyTerminal | null) => (t ? { ...t.state, network: t.network, pty: t instanceof ServiceTerminal } : null);

/** The size a new real terminal starts at, until the panel says its own. */
const START_SIZE = { cols: 100, rows: 30 };

/** Opens the project's terminal (or returns the running one, also one from before the app restarted). */
export async function openTerminal(p: TerminalProject) {
  const running = await found(p.id);
  if (running?.state.alive) return snapshot(running);
  const root = await realpath(p.root);
  const env = commandEnv(process.env, root);
  if (terminalServiceAvailable()) {
    const shell = ptyShell(process.platform, env);
    const [cmd, args] = sandboxed(p) ? sandboxArgv(await commandPolicy(p, root), shell.argv) : [shell.argv[0], shell.argv.slice(1)];
    const [c, a, e] = onHost(cmd, args, root, shell.env);
    inService.delete(p.id);
    const snap = await (await client()).call<ServiceSnapshot>("open", { id: p.id, cwd: root, argv: [c, ...a], env: e, network: p.network, ...START_SIZE });
    const term = new ServiceTerminal(p.id, client, snap, (added, s) => emit(p.id, added, s));
    inService.set(p.id, term);
    return snapshot(term);
  }
  if (process.platform === "win32") throw new ToolError("The terminal needs the terminal service (ngtr-terminal), which this build doesn't have.");
  const [cmd, args] = sandboxed(p) ? sandboxArgv(await commandPolicy(p, root), []) : ["/usr/bin/env", []];
  const term = Terminal.start(cmd, args, { cwd: root, env, dir: terminalDir(p.id), network: p.network }, (added, s) => emit(p.id, added, s));
  terminals.set(p.id, term);
  return snapshot(term);
}

async function own(id: string): Promise<AnyTerminal> {
  const t = await found(id);
  if (!t) throw new ToolError("No terminal is open in this project.");
  return t;
}

async function ownPty(id: string): Promise<ServiceTerminal> {
  const t = await own(id);
  if (!(t instanceof ServiceTerminal)) throw new ToolError("This terminal takes whole lines only.");
  return t;
}

export const terminalInput = async (id: string, line: string) => (await own(id)).input(line);
export const terminalKeys = async (id: string, data: string) => (await ownPty(id)).keys(data);
export const terminalResize = async (id: string, cols: number, rows: number) => (await ownPty(id)).resize(cols, rows);
export const terminalInterrupt = async (id: string) => (await own(id)).interrupt();
export const terminalClear = async (id: string) => (await own(id)).clear();

/** Ends the project's shell; a service that is gone has ended it already. */
export async function closeTerminal(id: string): Promise<void> {
  try {
    await (await found(id))?.stop();
  } catch {
    // Nothing left to end.
  }
  terminals.delete(id);
  inService.delete(id);
}

/** When the app quits: stop following, and leave the shells running for the next launch. */
export function detachAllTerminals(): void {
  for (const t of terminals.values()) t.detach();
  terminals.clear();
  void service?.then((c) => c.close(), () => undefined);
  service = null;
  inService.clear();
}

/** The agent's `read_terminal` tool: the last lines of the user's terminal, read only. */
export async function readTerminalTool(p: TerminalProject, a: { lines?: number }): Promise<ToolResult> {
  const t = await found(p.id).catch(() => null);
  if (!t) return { output: "The user has no terminal open in this project." };
  const n = Math.min(500, Math.max(1, Math.floor(Number(a.lines) || 100)));
  // A full-screen program shows its screen; otherwise the output, without colour and title escapes or carriage returns.
  const text = t.state.screen
    ? t.state.screen.lines.join("\n")
    : // eslint-disable-next-line no-control-regex -- escapes from the shell
      t.state.output.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\r+\n/g, "\n");
  const lines = text.trimEnd().split("\n");
  const shown = lines.slice(-n).join("\n");
  const s = t.state;
  const status = !s.alive ? "[the shell has ended]" : s.screen ? "[a full-screen program is showing; this is its screen]" : s.busy ? "[a command is still running]" : `[idle in ${s.cwd}; last exit code ${s.code ?? 0}]`;
  return { output: `${lines.length > n ? `[last ${n} of ${lines.length} lines]\n` : ""}${shown || "(empty)"}\n${status}` };
}
