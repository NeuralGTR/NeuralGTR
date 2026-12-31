/**
 * The app's side of the terminal service (`ngtr-terminal`, desktop/native/terminal; docs/product/code.md#terminal):
 * finds the running service through its file, or starts it, and speaks its JSON lines over the local socket. The
 * service owns the real terminals, so they keep running while the app quits and restarts.
 *
 * The service file and socket are in a folder only this user can open (`serviceDir`); the hello sends the token from
 * that file, so another user on the computer can't drive the terminals even if they reach the socket.
 *
 * Each build of the app names its service (`--build`), and replaces one from another build that has no open terminal.
 */

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { spawn } from "../start.js";
import { ToolError } from "./rules.js";

export interface ServiceScreen {
  lines: string[];
  cursor: [number, number];
  cols: number;
  rows: number;
}

export interface ServiceState {
  busy: boolean;
  alive: boolean;
  cwd: string;
  code: number | null;
  network: boolean;
  /** A full-screen program is showing; draw `screen`. */
  alt: boolean;
}

export interface ServiceSnapshot {
  history: string;
  screen: ServiceScreen;
  state: ServiceState;
}

export type ServiceEvent =
  | { ev: "output"; id: string; data: string; state: ServiceState; screen?: ServiceScreen | null }
  | { ev: "state"; id: string; state: ServiceState };

interface ServiceInfo {
  pid: number;
  endpoint: string;
  token: string;
  /** The build of `ngtr-terminal` that runs (`buildOf`); missing from services before builds were named. */
  build?: string;
}

/** Where the service keeps its file and socket: a folder of this user's in the temp folder. */
export function serviceDir(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  return path.join(os.tmpdir(), `neuralgtr-terminals-${uid}`, "service");
}

const CONNECT_MS = 3000;
const START_MS = 8000;
const CALL_MS = 15_000;

/** The service as an app of its own, beside the program or instead of it (macOS only). */
const HELPER = "NeuralGTR Terminal.app";
const HELPER_PROGRAM = "MacOS/ngtr-terminal";

/** `helper`: the app that `file` is in, on macOS. */
let binary: { file: string; build: string; helper: string | null } | null = null;

/** Names a build of the service by its contents, so a rebuilt or moved app is told apart from the one before. */
const buildOf = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);

/** Where `ngtr-terminal` is (next to the app, set once at start); without it the terminal falls back (terminal.ts). */
export function useTerminalService(file: string): void {
  const helper = path.join(path.dirname(file), HELPER);
  const inHelper = path.join(helper, "Contents", HELPER_PROGRAM);
  if (existsSync(inHelper)) binary = { file: inHelper, build: buildOf(inHelper), helper };
  else binary = existsSync(file) ? { file, build: buildOf(file), helper: null } : null;
}

/** Whether terminals go to the service: it is installed here, or running (ngtr reads the app's terminals through it). */
export const terminalServiceAvailable = () => binary !== null || readInfo() !== null;

/** Whether a service may be running: one that is gone leaves no file, or one with a process that has ended. */
export function terminalServiceRuns(): boolean {
  const info = readInfo();
  if (!info) return false;
  try {
    process.kill(info.pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readInfo(): ServiceInfo | null {
  try {
    const v = JSON.parse(readFileSync(path.join(serviceDir(), "service.json"), "utf8")) as Partial<ServiceInfo>;
    if (typeof v.pid !== "number" || typeof v.endpoint !== "string" || typeof v.token !== "string") return null;
    return { pid: v.pid, endpoint: v.endpoint, token: v.token, build: typeof v.build === "string" ? v.build : undefined };
  } catch {
    return null;
  }
}

/** One connection to the service: requests by `seq`, events to `onEvent`. */
export class ServiceClient {
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private buf = "";
  closed = false;

  private constructor(
    private socket: net.Socket,
    private onEvent: (e: ServiceEvent) => void,
    private onClose: () => void,
  ) {}

  /** Connects and says hello; resolves once the service answers `ready`. */
  static connect(info: ServiceInfo, onEvent: (e: ServiceEvent) => void, onClose: () => void): Promise<ServiceClient> {
    return new Promise((resolve, reject) => {
      const socket = net.connect(info.endpoint);
      // The connection never keeps a process alive by itself (ngtr exits when its session ends).
      socket.unref();
      const client = new ServiceClient(socket, onEvent, onClose);
      const fail = (e: Error) => {
        socket.destroy();
        reject(e);
      };
      const timer = setTimeout(() => fail(new Error("The terminal service didn't answer.")), CONNECT_MS);
      let ready = false;
      socket.setEncoding("utf8");
      socket.on("error", (e) => (ready ? client.close() : (clearTimeout(timer), fail(e))));
      socket.on("close", () => client.close());
      socket.on("data", (chunk: string) => {
        client.buf += chunk;
        let nl: number;
        while ((nl = client.buf.indexOf("\n")) >= 0) {
          const line = client.buf.slice(0, nl);
          client.buf = client.buf.slice(nl + 1);
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (!ready) {
            clearTimeout(timer);
            if (msg.ready !== true) return fail(new Error("The terminal service refused the connection."));
            ready = true;
            resolve(client);
          } else client.take(msg);
        }
      });
      socket.write(`${JSON.stringify({ hello: info.token })}\n`);
    });
  }

  private take(msg: Record<string, unknown>) {
    if (typeof msg.seq === "number") {
      const p = this.pending.get(msg.seq);
      if (!p) return;
      this.pending.delete(msg.seq);
      clearTimeout(p.timer);
      if (msg.ok === true) p.resolve(msg.result);
      else p.reject(new ToolError(typeof msg.error === "string" ? msg.error : "The terminal service failed."));
    } else if (typeof msg.ev === "string" && typeof msg.id === "string") this.onEvent(msg as unknown as ServiceEvent);
  }

  call<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    if (this.closed) return Promise.reject(new ToolError("The terminal service has stopped."));
    const seq = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new ToolError("The terminal service didn't answer."));
      }, CALL_MS);
      this.pending.set(seq, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.socket.write(`${JSON.stringify({ seq, op, ...args })}\n`);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.socket.destroy();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new ToolError("The terminal service has stopped."));
    }
    this.pending.clear();
    this.onClose();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * macOS counts a program an app starts as part of that app, even after the app quits, and so does a launchd job the
 * app loads: the Dock then keeps the app's tile as "running in background" while the service runs, and a tile that
 * won't open once the app was rebuilt or moved (a second copy, which hands over to the running one). Started with
 * `open` as a background-only app of its own, the service belongs to no copy of the app. That app ships with this one,
 * signed as a whole (scripts/build-terminal.mjs), and runs from a copy beside the service's folder. The copy is renamed
 * into place last and made again when a part is missing, as after macOS cleaned the temp folder.
 */
function macHelper(shipped: string, build: string): string {
  const folder = path.join(path.dirname(serviceDir()), `helper-${build}`);
  const app = path.join(folder, HELPER);
  if (!["Info.plist", HELPER_PROGRAM, "_CodeSignature/CodeResources"].every((f) => existsSync(path.join(app, "Contents", f)))) {
    const part = `${folder}.${process.pid}`;
    rmSync(part, { recursive: true, force: true });
    mkdirSync(part, { recursive: true, mode: 0o700 });
    cpSync(shipped, path.join(part, HELPER), { recursive: true });
    rmSync(folder, { recursive: true, force: true });
    renameSync(part, folder);
  }
  return app;
}

/**
 * Asks a service from another build to end so this build's can start; it refuses while a terminal is open, and then
 * stays in use (same protocol) until it ends itself. Whether it ended. Services from before `quit` existed answer it as
 * a bad request; one of those is ended directly when it has no live terminal.
 */
async function replaced(c: ServiceClient, info: ServiceInfo, ended: Promise<void>): Promise<boolean> {
  try {
    await c.call("quit");
    return false;
  } catch (e) {
    if (c.closed) return true;
    if (!(e instanceof Error) || !e.message.startsWith("Bad request")) return false;
  }
  const terms = await c.call<{ alive: boolean }[]>("list").catch(() => null);
  if (!terms || terms.some((t) => t.alive)) return false;
  try {
    process.kill(info.pid);
  } catch {
    return false;
  }
  await Promise.race([ended, sleep(CONNECT_MS)]);
  return c.closed;
}

/**
 * A connection to the running service, starting it when there is none. The service is started detached, so it
 * outlives the app; it ends itself a minute after its last terminal and client are gone. A service from another build
 * of the app (rebuilt, moved, updated) is replaced when it has no open terminal.
 */
export async function connectService(onEvent: (e: ServiceEvent) => void, onClose: () => void): Promise<ServiceClient> {
  const info = readInfo();
  if (info) {
    let stale = false;
    let gone = () => {};
    const ended = new Promise<void>((resolve) => (gone = resolve));
    const closed = () => {
      gone();
      if (!stale) onClose();
    };
    const c = await ServiceClient.connect(info, onEvent, closed).catch(() => null);
    // ngtr has no service of its own (`binary`), so it uses whichever runs.
    if (c && (!binary || info.build === binary.build)) return c;
    if (c) {
      stale = true;
      if (!(await replaced(c, info, ended))) {
        stale = false;
        return c;
      }
    }
  }
  if (!binary) throw new ToolError("The terminal service isn't installed with this app.");
  const { file, build, helper } = binary;
  const args = ["serve", "--dir", serviceDir(), "--build", build];
  const direct = () => spawn(file, args, { detached: true, stdio: "ignore", windowsHide: true, env: {} }).unref();
  if (helper) {
    // `open` starts it as an app of its own (`macHelper`); without it (no window session) the service starts directly.
    const opener = spawn("/usr/bin/open", ["-g", "-j", "-n", "-a", macHelper(helper, build), "--args", ...args], { stdio: "ignore", env: {} });
    opener.on("error", direct).on("exit", (code) => code !== 0 && direct());
  } else direct();
  const until = Date.now() + START_MS;
  while (Date.now() < until) {
    await sleep(50);
    const next = readInfo();
    if (next && next.build === build && next.pid !== info?.pid) return ServiceClient.connect(next, onEvent, onClose);
  }
  throw new ToolError("The terminal service didn't start.");
}
