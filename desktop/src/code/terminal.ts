/**
 * The terminal in NeuralGTR Code (docs/product/desktop.md#terminal): one shell per project that the user types
 * into and the agent can read (its `read_terminal` tool). It runs in the same sandbox as the agent's commands
 * (`seatbeltProfile`, `commandEnv`), so it writes only inside the project and temp folders and reaches the
 * network only when the project allows it.
 *
 * There is no pseudo-terminal (no native module): bash runs with pipes. Each line the user types is read from
 * fd 3 and run with `eval`; after it, the shell prints a marker with the exit code and folder, so the panel knows
 * when a command ended and where it is. While a command runs, typed lines go to its stdin (fd 0) instead, so
 * programs that ask for input still work. Full-screen programs (vim, top, less) need a real terminal and don't.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { realpath } from "node:fs/promises";
import os from "node:os";

import { ToolError, commandEnv, seatbeltProfile } from "./rules.js";
import { extraWrite, sandboxAvailable, tempDirs, type Project, type ToolResult } from "./tools.js";

/** Marks the end of a command: RS code US folder RS. Never written by the user's own lines (fd 3 only). */
const RS = "\x1e";
const US = "\x1f";

/**
 * The shell's loop. `trap : INT` lets Ctrl+C stop the running command without ending the shell (a trap, unlike an
 * ignored signal, isn't passed on to the commands). A read cut short by a signal is retried.
 */
export const SHELL_LOOP = [
  "exec 2>&1",
  "trap : INT",
  "export PAGER=cat GIT_PAGER=cat",
  `printf '${RS}0${US}%s${RS}' "$PWD"`,
  "while :; do",
  "  IFS= read -r -u 3 __ngtr_line; __ngtr_r=$?",
  '  if [ "$__ngtr_r" -ne 0 ]; then [ "$__ngtr_r" -gt 128 ] && continue; break; fi',
  '  eval "$__ngtr_line"',
  `  printf '${RS}%s${US}%s${RS}' "$?" "$PWD"`,
  "done",
].join("\n");

/** Splits shell output into text and end-of-command markers; an unfinished marker stays in `rest`. */
export function parseOutput(chunk: string): { text: string; marks: { code: number; cwd: string }[]; rest: string } {
  let text = "";
  const marks: { code: number; cwd: string }[] = [];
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
    if (sep > 0) marks.push({ code: Number(body.slice(0, sep)) || 0, cwd: body.slice(sep + 1) });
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

/** One shell. `onChange` gets each new piece of output and the state after it. */
export class Terminal {
  private child: ChildProcess;
  private pending = "";
  state: TerminalState;

  constructor(cmd: string, args: string[], opts: { cwd: string; env: Record<string, string> }, private onChange: (added: string, s: TerminalState) => void) {
    this.state = { output: "", cwd: opts.cwd, busy: true, alive: true, code: null };
    this.child = spawn(cmd, [...args, "/bin/bash", "--noprofile", "--norc", "-c", SHELL_LOOP], {
      cwd: opts.cwd,
      env: opts.env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    });
    const read = (d: Buffer) => this.take(d.toString("utf8"));
    this.child.stdout?.on("data", read);
    this.child.stderr?.on("data", read);
    this.child.on("error", (e) => this.end(`\n${e.message}\n`));
    this.child.on("close", (code) => this.end(`\n[shell ended${code ? ` with code ${code}` : ""}]\n`));
    // A program that stops reading its input mustn't crash the app.
    for (const s of [this.child.stdin, this.child.stdio[3]]) (s as NodeJS.WritableStream | null)?.on?.("error", () => undefined);
  }

  private take(data: string) {
    const { text, marks, rest } = parseOutput(this.pending + data);
    this.pending = rest;
    this.append(text);
    for (const m of marks) Object.assign(this.state, { busy: false, cwd: m.cwd, code: m.code });
    if (text || marks.length) this.onChange(text, this.state);
  }

  private append(text: string) {
    this.state.output += text;
    if (this.state.output.length > MAX_OUTPUT) this.state.output = this.state.output.slice(-MAX_OUTPUT);
  }

  private end(note: string) {
    if (!this.state.alive) return;
    this.append(note);
    Object.assign(this.state, { alive: false, busy: false });
    this.onChange(note, this.state);
  }

  /** A typed line: a new command when idle, the running command's input when busy. */
  input(line: string): void {
    if (!this.state.alive) throw new ToolError("The terminal has ended. Start a new one.");
    if (line.length > MAX_LINE) throw new ToolError("That line is too long.");
    const clean = line.replace(/\r?\n/g, " ");
    if (this.state.busy) {
      this.append(`${clean}\n`);
      this.onChange(`${clean}\n`, this.state);
      (this.child.stdin as NodeJS.WritableStream | null)?.write(`${clean}\n`);
      return;
    }
    const echo = `$ ${clean}\n`;
    this.append(echo);
    this.state.busy = true;
    this.onChange(echo, this.state);
    (this.child.stdio[3] as NodeJS.WritableStream | null)?.write(`${clean}\n`);
  }

  /** Ctrl+C: interrupts the running command; the shell stays. */
  interrupt(): void {
    if (!this.state.alive || !this.state.busy) return;
    this.signal("SIGINT");
  }

  clear(): void {
    this.state.output = "";
  }

  stop(): void {
    if (!this.state.alive) return;
    this.signal("SIGTERM");
    const pid = this.child.pid;
    setTimeout(() => {
      if (this.state.alive && pid) this.signal("SIGKILL");
    }, 2000).unref();
  }

  private signal(sig: NodeJS.Signals) {
    try {
      if (this.child.pid) process.kill(-this.child.pid, sig);
    } catch {
      this.child.kill(sig);
    }
  }
}

// ---------- one terminal per project ----------

export interface TerminalProject extends Project {
  id: string;
}

const terminals = new Map<string, { term: Terminal; network: boolean }>();

/** What the page gets: the state plus whether the sandbox setting changed since the shell started. */
const snapshot = (id: string) => {
  const t = terminals.get(id);
  return t ? { ...t.term.state, network: t.network } : null;
};

/** Opens the project's terminal (or returns the running one). `emit` sends output to the page. */
export async function openTerminal(p: TerminalProject, emit: (projectId: string, added: string, s: TerminalState) => void) {
  const old = terminals.get(p.id);
  if (old?.term.state.alive) return snapshot(p.id);
  const root = await realpath(p.root);
  const env = commandEnv(process.env, root);
  const [cmd, args] = sandboxAvailable()
    ? ["/usr/bin/sandbox-exec", ["-p", seatbeltProfile({ root, home: os.homedir(), tmp: await tempDirs(), network: p.network, write: extraWrite(p) })]]
    : ["/usr/bin/env", []];
  const term = new Terminal(cmd as string, args as string[], { cwd: root, env }, (added, s) => emit(p.id, added, s));
  terminals.set(p.id, { term, network: p.network });
  return snapshot(p.id);
}

const own = (id: string) => {
  const t = terminals.get(id);
  if (!t) throw new ToolError("No terminal is open in this project.");
  return t.term;
};

export const terminalState = (id: string) => snapshot(id);
export const terminalInput = (id: string, line: string) => own(id).input(line);
export const terminalInterrupt = (id: string) => own(id).interrupt();
export const terminalClear = (id: string) => own(id).clear();

export function closeTerminal(id: string): void {
  terminals.get(id)?.term.stop();
  terminals.delete(id);
}

export function stopAllTerminals(): void {
  for (const t of terminals.values()) t.term.stop();
  terminals.clear();
}

/** The agent's `read_terminal` tool: the last lines of the user's terminal, read only. */
export async function readTerminalTool(p: TerminalProject, a: { lines?: number }): Promise<ToolResult> {
  const t = terminals.get(p.id);
  if (!t) return { output: "The user has no terminal open in this project." };
  const n = Math.min(500, Math.max(1, Math.floor(Number(a.lines) || 100)));
  // eslint-disable-next-line no-control-regex -- colour escapes from the shell
  const lines = t.term.state.output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trimEnd().split("\n");
  const shown = lines.slice(-n).join("\n");
  const s = t.term.state;
  const status = !s.alive ? "[the shell has ended]" : s.busy ? "[a command is still running]" : `[idle in ${s.cwd}; last exit code ${s.code ?? 0}]`;
  return { output: `${lines.length > n ? `[last ${n} of ${lines.length} lines]\n` : ""}${shown || "(empty)"}\n${status}` };
}
