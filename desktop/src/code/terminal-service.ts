/**
 * The app's side of the terminal service (`ngtr-terminal`, desktop/native/terminal; docs/product/desktop.md#terminal):
 * finds the running service through its file, or starts it, and speaks its JSON lines over the local socket. The
 * service owns the real terminals, so they keep running while the app quits and restarts.
 *
 * The service file and socket are in a folder only this user can open (`serviceDir`); the hello sends the token from
 * that file, so another user on the computer can't drive the terminals even if they reach the socket.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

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
}

/** Where the service keeps its file and socket: a folder of this user's in the temp folder. */
export function serviceDir(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  return path.join(os.tmpdir(), `neuralgtr-terminals-${uid}`, "service");
}

const CONNECT_MS = 3000;
const START_MS = 8000;
const CALL_MS = 15_000;

let binary: string | null = null;

/** Where `ngtr-terminal` is (next to the app, set once at start); without it the terminal falls back (terminal.ts). */
export function useTerminalService(file: string): void {
  binary = existsSync(file) ? file : null;
}

/** Whether terminals go to the service: it is installed here, or running (ngtr reads the app's terminals through it). */
export const terminalServiceAvailable = () => binary !== null || readInfo() !== null;

function readInfo(): ServiceInfo | null {
  try {
    const v = JSON.parse(readFileSync(path.join(serviceDir(), "service.json"), "utf8")) as Partial<ServiceInfo>;
    return typeof v.pid === "number" && typeof v.endpoint === "string" && typeof v.token === "string" ? (v as ServiceInfo) : null;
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
 * A connection to the running service, starting it when there is none. The service is started detached, so it
 * outlives the app; it ends itself a minute after its last terminal and client are gone.
 */
export async function connectService(onEvent: (e: ServiceEvent) => void, onClose: () => void): Promise<ServiceClient> {
  const info = readInfo();
  if (info) {
    const c = await ServiceClient.connect(info, onEvent, onClose).catch(() => null);
    if (c) return c;
  }
  if (!binary) throw new ToolError("The terminal service isn't installed with this app.");
  const child = spawn(binary, ["serve", "--dir", serviceDir()], { detached: true, stdio: "ignore", windowsHide: true, env: {} });
  child.unref();
  const until = Date.now() + START_MS;
  while (Date.now() < until) {
    await sleep(50);
    const next = readInfo();
    if (next && next.pid === child.pid) return ServiceClient.connect(next, onEvent, onClose);
  }
  throw new ToolError("The terminal service didn't start.");
}
