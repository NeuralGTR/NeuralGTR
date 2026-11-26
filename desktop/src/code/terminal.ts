/**
 * The terminal in NeuralGTR Code (docs/product/desktop.md#terminal): one shell per project that the user types
 * into and the agent can read (its `read_terminal` tool). It runs in the same sandbox as the agent's commands
 * (`seatbeltProfile`, `commandEnv`), so it writes only inside the project and temp folders and reaches the
 * network only when the project allows it.
 *
 * There is no pseudo-terminal (no native module): bash runs with its input and output in files of a private folder
 * (`terminalDir`), so it outlives the app and is picked up again when the app starts. Each line the user types goes
 * through a FIFO the shell reads with `read` and runs with `eval`; around it the shell writes a start marker, the
 * line, and an end marker with the exit code and folder, so the panel knows when a command ran and where it is, also
 * after a restart. While a command runs, typed lines go to its stdin (a second FIFO), so programs that ask for input
 * still work. The output goes to a log file the app reads as it grows. Full-screen programs (vim, top, less) need a
 * real terminal and don't work.
 */

import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from "node:fs";
import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { onHost } from "./host-command.js";
import { ToolError, commandEnv } from "./rules.js";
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

// ---------- one terminal per project ----------

export interface TerminalProject extends Project {
  id: string;
}

const terminals = new Map<string, Terminal>();
let emit: (projectId: string, added: string, s: TerminalState) => void = () => undefined;

/** Where terminal output goes (every app window); set once by host.ts. */
export function setTerminalEmitter(fn: typeof emit): void {
  emit = fn;
}

/** The project's terminal: the one this launch has, else one an earlier launch left running. */
function found(id: string): Terminal | null {
  const t = terminals.get(id);
  if (t?.state.alive) return t;
  const back = existsSync(terminalDir(id)) ? Terminal.attach(terminalDir(id), (added, s) => emit(id, added, s)) : null;
  if (back) terminals.set(id, back);
  return back;
}

/** What the page gets: the state plus the network setting the shell started with. */
const snapshot = (t: Terminal | null) => (t ? { ...t.state, network: t.network } : null);

/** Opens the project's terminal (or returns the running one, also one from before the app restarted). */
export async function openTerminal(p: TerminalProject) {
  const running = found(p.id);
  if (running) return snapshot(running);
  if (process.platform === "win32") throw new ToolError("The terminal needs macOS or Linux for now.");
  const root = await realpath(p.root);
  const env = commandEnv(process.env, root);
  const [cmd, args] = sandboxed(p) ? sandboxArgv(await commandPolicy(p, root), []) : ["/usr/bin/env", []];
  const term = Terminal.start(cmd, args, { cwd: root, env, dir: terminalDir(p.id), network: p.network }, (added, s) => emit(p.id, added, s));
  terminals.set(p.id, term);
  return snapshot(term);
}

const own = (id: string) => {
  const t = found(id);
  if (!t) throw new ToolError("No terminal is open in this project.");
  return t;
};

export const terminalState = (id: string) => snapshot(found(id));
export const terminalInput = (id: string, line: string) => own(id).input(line);
export const terminalInterrupt = (id: string) => own(id).interrupt();
export const terminalClear = (id: string) => own(id).clear();

export function closeTerminal(id: string): void {
  found(id)?.stop();
  terminals.delete(id);
}

/** When the app quits: stop reading, and leave the shells running for the next launch. */
export function detachAllTerminals(): void {
  for (const t of terminals.values()) t.detach();
  terminals.clear();
}

/** The agent's `read_terminal` tool: the last lines of the user's terminal, read only. */
export async function readTerminalTool(p: TerminalProject, a: { lines?: number }): Promise<ToolResult> {
  const t = found(p.id);
  if (!t) return { output: "The user has no terminal open in this project." };
  const n = Math.min(500, Math.max(1, Math.floor(Number(a.lines) || 100)));
  // eslint-disable-next-line no-control-regex -- colour escapes from the shell
  const lines = t.state.output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trimEnd().split("\n");
  const shown = lines.slice(-n).join("\n");
  const s = t.state;
  const status = !s.alive ? "[the shell has ended]" : s.busy ? "[a command is still running]" : `[idle in ${s.cwd}; last exit code ${s.code ?? 0}]`;
  return { output: `${lines.length > n ? `[last ${n} of ${lines.length} lines]\n` : ""}${shown || "(empty)"}\n${status}` };
}
