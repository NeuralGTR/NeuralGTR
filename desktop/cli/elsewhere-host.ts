/**
 * The far side of a project over SSH or in WSL (docs/product/remote.md#projects-over-ssh-and-in-wsl), on the computer
 * that has the files:
 *
 * - the bridge (`elsewhere-bridge`) is what the connection runs. It joins the connection to the host and ends with it;
 * - the host (`elsewhere-host`) is ngtr's agent host in the background, started by the first bridge. It outlives a
 *   dropped connection, so a turn goes on and the next connection catches up, and ends itself once nobody is
 *   connected and nothing runs.
 *
 * They meet at a Unix socket in a folder only this user can open: whoever can connect to it is already this user.
 */

import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";

import type { AgentHost } from "@/lib/agent/host";
import { MAX_MESSAGE, serveHost } from "@/lib/agent/wire";
import { ELSEWHERE_CLOSE, ELSEWHERE_LOOK, ELSEWHERE_OPEN, type FolderList } from "@/lib/elsewhere/protocol";
import { fullAccess } from "@/lib/pairing/full-access";
import type { ServeHello } from "@/lib/pairing/serve-protocol";

import { ToolError } from "../src/code/rules.js";
import { sandboxAvailable } from "../src/code/tools.js";

import { asCodeProject, type Folders } from "./projects.js";

export const BRIDGE = "elsewhere-bridge";
export const BACKGROUND_HOST = "elsewhere-host";

/** The host tells a bridge that it is about to start again, with the models set up since it started. */
const AGAIN = "again\n";
const IDLE_MS = 15 * 60_000;
const START_MS = 30_000;
const MAX_FOLDERS = 2000;

/** The socket's folder, beside `script` (this build's file). Refused when it isn't this user's own. */
export function runDir(script: string): string {
  const dir = path.join(path.dirname(path.resolve(script)), "run");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid())) throw new Error(`${dir} isn't this user's folder.`);
  chmodSync(dir, 0o700);
  return dir;
}

const reach = (at: string) =>
  new Promise<Socket | null>((resolve) => {
    const s = connect(at);
    s.once("connect", () => resolve(s));
    s.once("error", () => resolve(null));
  });

/** Joins this process's input and output to the host, starting the host when there is none. Ends with the connection. */
export async function elsewhereBridge(script: string): Promise<never> {
  const at = path.join(runDir(script), "host");
  const { stdin, stdout } = process;
  stdout.on("error", () => process.exit(0));
  stdin.on("end", () => process.exit(0));
  for (const until = Date.now() + START_MS; Date.now() < until; ) {
    let s = await reach(at);
    if (!s) {
      // Its own session and no output, so it goes on when the connection's processes are ended.
      spawn(process.execPath, [path.resolve(script), BACKGROUND_HOST], { cwd: os.homedir(), detached: true, stdio: "ignore" }).unref();
      for (let i = 0; i < 100 && !s; i++) {
        await new Promise((r) => setTimeout(r, 100));
        s = await reach(at);
      }
      if (!s) continue;
    }
    const socket = s;
    const again = await new Promise<boolean>((resolve) => {
      let first = true;
      socket.on("data", (d: Buffer) => {
        if (first && d.toString("utf8") === AGAIN) return resolve(true);
        first = false;
        if (!stdout.write(d)) {
          socket.pause();
          stdout.once("drain", () => socket.resume());
        }
      });
      stdin.pipe(socket);
      stdin.resume();
      socket.on("error", () => undefined);
      socket.on("close", () => (first ? resolve(true) : process.exit(1)));
    });
    if (!again) break;
    stdin.unpipe(socket);
    socket.destroy();
    await new Promise((r) => setTimeout(r, 200));
  }
  process.stderr.write("ngtr didn't start on this computer.\n");
  process.exit(1);
}

/** Taken for as long as this process runs; a lock left by one that is gone is taken over. */
function lock(file: string): boolean {
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(file, "wx", 0o600);
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch {
      try {
        process.kill(Number(readFileSync(file, "utf8")) || 0, 0);
        return false;
      } catch {
        rmSync(file, { force: true });
      }
    }
  }
  return false;
}

/** The folders under `typed` (from the home folder, `~` for it), for choosing a project. Names only. */
export function lookIn(typed: unknown, home = os.homedir()): FolderList {
  const dir = folderPath(typed, home);
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((e) => !e.name.startsWith(".") && (e.isDirectory() || (e.isSymbolicLink() && !!statSync(path.join(dir, e.name), { throwIfNoEntry: false })?.isDirectory())))
      .map((e) => e.name);
  } catch {
    throw new ToolError(`${dir} can't be opened.`);
  }
  names.sort((a, b) => a.localeCompare(b));
  const parent = path.dirname(dir);
  return { path: dir, home, parent: parent === dir ? null : parent, folders: names.slice(0, MAX_FOLDERS), more: names.length > MAX_FOLDERS };
}

export function folderPath(typed: unknown, home = os.homedir()): string {
  if (typeof typed !== "string" || typed.length > 4096 || typed.includes("\0")) throw new ToolError("That isn't a folder.");
  const t = typed.trim();
  return !t || t === "~" ? home : t.startsWith("~/") ? path.join(home, t.slice(2)) : path.resolve(home, t);
}

/** The projects opened from other computers, kept for the next time. */
function keptFolders(file: string) {
  const read = (): string[] => {
    try {
      const v: unknown = JSON.parse(readFileSync(file, "utf8"));
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const write = (list: string[]) => {
    writeFileSync(`${file}.tmp`, JSON.stringify(list), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  return { read, add: (dir: string) => write([dir, ...read().filter((d) => d !== dir)].slice(0, 100)), remove: (dir: string) => write(read().filter((d) => d !== dir)) };
}

/** Until nobody is connected and nothing runs any more; false when another one is already there. */
export async function elsewhereHost(o: {
  dir: string;
  /** Where the socket is (`runDir`). */
  run: string;
  host: AgentHost;
  folders: Folders;
  sandbox: boolean;
  models: () => Promise<unknown>;
  /** What the models depend on (the account, added providers): files that, once changed, need a new start. */
  setup: readonly string[];
}): Promise<boolean> {
  const at = path.join(o.run, "host");
  const lockFile = path.join(o.run, "lock");
  if (!lock(lockFile)) return false;
  process.once("exit", () => {
    rmSync(at, { force: true });
    rmSync(lockFile, { force: true });
  });
  const stamp = () => o.setup.map((f) => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0).join();
  const started = stamp();
  const kept = keptFolders(path.join(o.dir, "elsewhere.json"));
  for (const f of kept.read())
    try {
      o.folders.open(f);
    } catch {
      // Not there right now (a disk that isn't mounted): offered again the next time.
    }
  const closed = new Set<string>();
  /** The one opened last comes first. */
  const shown = () => {
    const order = kept.read();
    return o.folders.list().filter((f) => !closed.has(f.id)).sort((a, b) => order.indexOf(a.root) - order.indexOf(b.root));
  };
  await o.host.load();
  const remote = async (channel: string, arg?: unknown): Promise<unknown> => {
    if (channel === "code:projects") return shown().map(asCodeProject);
    if (channel === "code:info") return { sandbox: o.sandbox && sandboxAvailable(), platform: process.platform };
    if (channel === "code:models") return o.models();
    return o.folders.call(channel, arg);
  };
  const may = fullAccess(o.host, remote, (id) => shown().some((f) => f.id === id));
  const call = async (channel: string, arg: unknown): Promise<unknown> => {
    const a = (arg ?? {}) as { path?: unknown; project?: unknown };
    // Only the app itself asks these, never its page (src/code/elsewhere.ts keeps them apart).
    if (channel === ELSEWHERE_LOOK) return lookIn(a.path);
    if (channel === ELSEWHERE_OPEN) {
      const p = o.folders.open(folderPath(a.path));
      closed.delete(p.id);
      kept.add(p.root);
      return asCodeProject(p);
    }
    if (channel === ELSEWHERE_CLOSE) {
      const p = o.folders.get(String(a.project));
      if (p) {
        closed.add(p.id);
        kept.remove(p.root);
      }
      return true;
    }
    return may.call!(channel, arg);
  };

  const instance = randomUUID();
  const sockets = new Set<Socket>();
  const busy = () => Object.keys(o.host.snapshot().running).length > 0;
  return new Promise<boolean>((resolve) => {
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      clearTimeout(quiet);
      if (sockets.size) return;
      quiet = setTimeout(() => (sockets.size || busy() ? rest() : stop()), IDLE_MS);
    };
    const stop = () => {
      clearTimeout(quiet);
      server.close();
      rmSync(at, { force: true });
      resolve(true);
    };
    const server = createServer((s) => {
      s.on("error", () => s.destroy());
      if (stamp() !== started && !sockets.size && !busy()) {
        s.end(AGAIN);
        return stop();
      }
      sockets.add(s);
      clearTimeout(quiet);
      const conn = serveHost(
        o.host,
        (m) => {
          if (s.writableLength > 2 * MAX_MESSAGE) return s.destroy();
          s.write(`${JSON.stringify(m.t === "hello" ? ({ ...m, instance } satisfies ServeHello) : m)}\n`);
        },
        { ...may, call },
      );
      let rest0: Buffer[] = [];
      let size = 0;
      s.on("data", (d: Buffer) => {
        let from = 0;
        for (let i = d.indexOf(10); i >= 0; i = d.indexOf(10, from)) {
          conn.receive(Buffer.concat([...rest0, d.subarray(from, i)]).toString("utf8"));
          rest0 = [];
          size = 0;
          from = i + 1;
        }
        if (from < d.length) rest0.push(d.subarray(from));
        size += d.length - from;
        if (size > MAX_MESSAGE) s.destroy();
      });
      s.on("close", () => {
        sockets.delete(s);
        conn.close();
        rest();
      });
    });
    server.on("error", () => resolve(false));
    // Whatever is left here belongs to one that is gone: this process holds the lock.
    rmSync(at, { force: true });
    server.listen(at, () => {
      chmodSync(at, 0o600);
      rest();
    });
  });
}
