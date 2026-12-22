/**
 * The connection to another computer over the system's `ssh`, or to a WSL distribution on this PC
 * (docs/product/remote.md#projects-over-ssh-and-in-wsl), for the app (elsewhere-ipc.ts) and `ngtr ssh`
 * (cli/elsewhere.ts). It runs one `ssh` (or `wsl.exe`) whose input and output are the connection: first a short script
 * looks what is there (elsewhere-script.ts), then the agent's protocol, one message per line.
 *
 * `ssh` is the user's own, with their config, agent and known hosts. Nothing here turns off a check, takes a password
 * or sends a key of this computer's: in the app `BatchMode` makes ssh fail where it would have asked, and the page
 * says what to do in a terminal.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import { gzipSync } from "node:zlib";

import { link, startLink, troubleFrom, type LinkEvent, type LinkState, type Plan, type Trouble } from "@/lib/elsewhere/machine";
import type { Target } from "@/lib/elsewhere/target";
import { MAX_MESSAGE, parseClientMessage, type ClientMessage, type ServerMessage } from "@/lib/agent/wire";

import { bridgeScript, LAUNCHER, MARK, type Build } from "./elsewhere-script.js";
import { onHost } from "./host-command.js";

export interface Package extends Build {
  gzip: Buffer;
}

/** `ngtr`'s single file as it is sent to another computer. */
export function packageFrom(file: string, version: string): Package {
  const data = readFileSync(file);
  return { version, sha256: createHash("sha256").update(data).digest("hex"), gzip: gzipSync(data) };
}

/** The connection's command line. `ask`: there is a terminal for ssh's own questions. */
export function targetCommand(t: Target, script: string, o: { ask: boolean }): [string, string[]] {
  if (t.kind === "wsl") return ["wsl.exe", ["-d", t.distro, "--exec", "sh", "-c", script]];
  const options = [
    ...(o.ask ? [] : ["BatchMode=yes"]),
    // A connection that died without a word is noticed in under a minute.
    "ServerAliveInterval=15",
    "ServerAliveCountMax=3",
    // The host's own entry may be set up for a person's shell; this connection forwards nothing and runs one command.
    "ClearAllForwardings=yes",
    "RemoteCommand=none",
    "RequestTTY=no",
  ];
  return ["ssh", [...options.flatMap((x) => ["-o", x]), ...(t.port ? ["-p", String(t.port)] : []), "--", t.host, `sh -c '${script}'`]];
}

/** The other computer's words in an error or a plan: one line, nothing invisible, not long. */
const clean = (s: unknown, max = 300) => (typeof s === "string" ? s.replace(/[\p{C}]+/gu, " ").trim().slice(0, max) : "");

type Said = { t?: unknown } & Record<string, unknown>;
function planFrom(m: Said, p: Package): Plan | null {
  if ((m.platform !== "darwin" && m.platform !== "linux") || typeof m.arch !== "string" || !/^\w{1,16}$/.test(m.arch) || typeof m.node !== "string" || !/^[\w.+-]{1,40}$/.test(m.node)) return null;
  return { platform: m.platform, arch: m.arch, node: m.node, dir: clean(m.dir), size: p.gzip.length, version: p.version };
}

export interface Elsewhere {
  state(): LinkState;
  /** The user's yes to what `asking` says. */
  install(): void;
  /**
   * One message from the client (the window's page), while live. A call of the app's own, or a message that isn't the
   * protocol's, is refused: a page can't open a folder over there by itself.
   */
  send(message: unknown): void;
  /** A call of the app's own (lib/elsewhere/protocol.ts). */
  ask(channel: string, arg: unknown): Promise<unknown>;
  /** Now instead of after the wait, or once more after a failure. */
  retry(): void;
  close(): void;
}

const NOT_CONNECTED = "Not connected to the other computer.";
const LOOK_MS = 60_000;
/** A greeting from the other computer's shell before our first line. */
const MAX_NOISE = 256 * 1024;

export function connectElsewhere(o: {
  target: Target;
  pack: Package;
  ask: boolean;
  /** Only look and install: closed once `ngtr` is there, in the state `starting`. */
  onlyInstall?: boolean;
  onState: (s: LinkState) => void;
  /** A protocol message from the other computer: data for the client, never an instruction for this side. */
  onMessage: (line: string) => void;
}): Elsewhere {
  let state = startLink();
  let was = { live: false, links: 0, tries: 0 };
  let child: ChildProcess | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;
  // The app's own calls count down from -1, the client's up from 1, so an answer finds the one who asked.
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 0;
  const write = (m: ClientMessage) => {
    if (state.status !== "live" || !child?.stdin) throw new Error(NOT_CONNECTED);
    child.stdin.write(`${JSON.stringify(m)}\n`);
  };
  const message = (text: string) => {
    if (waiting.size && text.startsWith('{"t":"reply","id":-')) {
      let m: Extract<ServerMessage, { t: "reply" }>;
      try {
        m = JSON.parse(text) as typeof m;
      } catch {
        return; // The other computer's mistake, or its try: never this process's crash.
      }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.ok) w?.resolve(m.value);
      else w?.reject(new Error(clean(m.error) || NOT_CONNECTED));
      return;
    }
    o.onMessage(text);
  };

  const send = (ev: LinkEvent) => {
    const r = link(state, ev, was);
    was = r.was;
    const changed = r.state !== state;
    state = r.state;
    if (changed) o.onState(state);
    for (const e of r.effects) {
      if (e.type === "start") start(e.attempt);
      if (e.type === "send-install") install(e.attempt);
      if (e.type === "run" && !o.onlyInstall) child?.stdin?.write("run\n");
      if (e.type === "wait") timer = setTimeout(() => send({ type: "again" }), e.ms);
      if (e.type === "stop") {
        clearTimeout(timer);
        clearTimeout(limit);
        for (const w of waiting.values()) w.reject(new Error(NOT_CONNECTED));
        waiting.clear();
        const c = child;
        child = null;
        c?.stdin?.end();
        c?.kill();
      }
    }
  };

  const install = (attempt: number) => {
    const stdin = child?.stdin;
    if (!stdin) return;
    stdin.write(`install ${o.pack.gzip.length}\n`);
    const step = 64 * 1024;
    let at = 0;
    const next = () => {
      if (child?.stdin !== stdin || at >= o.pack.gzip.length) return;
      const chunk = o.pack.gzip.subarray(at, at + step);
      stdin.write(chunk, (e) => {
        if (e) return;
        at += chunk.length;
        send({ type: "sent", attempt, bytes: at });
        next();
      });
    };
    next();
  };

  const start = (attempt: number) => {
    clearTimeout(timer);
    const [cmd, args] = targetCommand(o.target, bridgeScript(o.pack), { ask: o.ask });
    const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
    const [run, runArgs, runEnv] = onHost(cmd, args, os.homedir(), env);
    let c: ChildProcess;
    try {
      c = spawn(run, runArgs, { cwd: os.homedir(), env: runEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      return send({ type: "ended", attempt, trouble: "no-program", detail: clean(e instanceof Error ? e.message : String(e)) });
    }
    child = c;
    let stderr = "";
    let said: { trouble: Trouble; detail: string } | null = null;
    let up = false;
    let running = false;
    let noise = 0;
    let rest: Buffer[] = [];
    let size = 0;
    const end = (trouble: Trouble, detail: string) => send({ type: "ended", attempt, trouble, detail });
    if (!o.ask) limit = setTimeout(() => end("unreachable", ""), LOOK_MS);

    const answer = (m: Said) => {
      if (m.t === "found") {
        const plan = planFrom(m, o.pack);
        if (!plan) return end("other", "");
        clearTimeout(limit);
        running = m.installed === true;
        send({ type: "found", attempt, plan, installed: running });
      } else if (m.t === "installed") {
        running = true;
        send({ type: "installed", attempt });
      } else if (m.t === "no-node" || m.t === "unsupported") said = { trouble: m.t, detail: "" };
      else if (m.t === "old-node") said = { trouble: "old-node", detail: clean(m.node, 40) };
      else if (m.t === "failed") said = { trouble: "install", detail: clean(m.error) };
    };
    const line = (text: string) => {
      if (child !== c) return;
      if (up) return message(text);
      if (text.startsWith(MARK)) {
        try {
          answer(JSON.parse(text.slice(MARK.length)) as Said);
        } catch {
          // Not ours after all.
        }
        return;
      }
      // The agent's own first message, once it runs.
      if (running && text.startsWith('{"t":"hello"')) {
        up = true;
        send({ type: "up", attempt });
        return o.onMessage(text);
      }
      noise += text.length;
      if (noise > MAX_NOISE) end("other", "");
    };
    c.stdout?.on("data", (d: Buffer) => {
      let from = 0;
      for (let i = d.indexOf(10); i >= 0; i = d.indexOf(10, from)) {
        const text = Buffer.concat([...rest, d.subarray(from, i)]).toString("utf8");
        rest = [];
        size = 0;
        from = i + 1;
        line(text);
      }
      if (from < d.length) rest.push(d.subarray(from));
      size += d.length - from;
      if (size > 2 * MAX_MESSAGE) end("other", "The other computer sent something far too large.");
    });
    c.stderr?.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString("utf8")).slice(-4096);
    });
    // With a terminal, ssh asks its questions there itself; what it prints is only kept.
    c.stdin?.on("error", () => undefined);
    c.on("error", (e: NodeJS.ErrnoException) => end(e.code === "ENOENT" ? "no-program" : "other", clean(e.message)));
    c.on("close", (code) => {
      if (said) return end(said.trouble, said.detail);
      const last = clean(stderr.trim().split("\n").at(-1));
      if (up) return end("unreachable", last);
      end(running && code !== 255 ? "stopped" : troubleFrom(stderr, code), last);
    });
  };

  send({ type: "open" });
  return {
    state: () => state,
    install: () => send({ type: "install" }),
    send(raw) {
      const m = parseClientMessage(raw);
      if (!m || m.id <= 0 || (m.t === "call" && m.channel.startsWith("elsewhere:"))) throw new Error("Not allowed.");
      write(m);
    },
    ask: (channel, arg) =>
      new Promise((resolve, reject) => {
        const id = --nextId;
        write({ t: "call", id, channel, arg });
        waiting.set(id, { resolve, reject });
      }),
    retry: () => send({ type: "retry" }),
    close: () => send({ type: "close" }),
  };
}

/**
 * `ngtr` in the user's own terminal on the other computer, once it is installed there: a command they could type
 * themselves. `folder` is from the home folder there; the far shell reads the words, so each is quoted.
 */
export function terminalCommand(t: Target, folder: string, args: readonly string[]): [string, string[]] {
  const words = [...(folder ? ["--dir", folder.replace(/^~(\/|$)/, "") || "."] : []), ...args];
  if (t.kind === "wsl") return ["wsl.exe", ["-d", t.distro, "--cd", "~", "--exec", LAUNCHER, ...words]];
  const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  return ["ssh", ["-t", ...(t.port ? ["-p", String(t.port)] : []), "--", t.host, [LAUNCHER, ...words.map(quote)].join(" ")]];
}
