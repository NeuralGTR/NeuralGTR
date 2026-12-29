/**
 * The app's chats, settings and account (docs/product/desktop-core.md#chats-settings-and-accounts): the web app's own
 * code in a worker thread (web/src/lib/workspace/worker.ts), which finds here what it has in the Electron window: the
 * bundled server, the main process's calls and events, and a file to keep things in. The app asks with `chat:state` and
 * `chat:command`, and hears `chat:event`; `chat:reset` means the worker started again and the state is asked for anew.
 */

import { chmodSync, closeSync, openSync } from "node:fs";
import { Worker } from "node:worker_threads";

import type { ChatEvent, ChatState } from "@/lib/workspace/protocol";
import type { CodePart, FromWorkspace, ToWorkspace, WorkspaceData } from "@/lib/workspace/worker";
import { fromLine, toLine } from "@/lib/workspace/wire";
import { translator } from "@/lib/i18n/core";

export interface WorkspaceHost {
  /** The worker's bundle. */
  script: string;
  data: () => Omit<WorkspaceData, "code">;
  /** A call a window of the Electron app may make. */
  call: (channel: string, arg: unknown) => Promise<unknown>;
  notice: (channel: string, data: unknown) => void;
  /** Why chats and settings can't be saved now, and null when they can again. */
  unsaved: (error: string | null) => void;
  code: { get: () => CodePart; change: (c: CodePart) => Promise<unknown> };
}

type Ask = Omit<Extract<ToWorkspace, { t: "ask" }>, "t" | "id">;
interface Waiting extends Ask {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

/** It started, and stopped by itself this soon: starting it again won't help. */
const TOO_SOON_MS = 10_000;
const STOP_MS = 3000;

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function openWorkspace(o: WorkspaceHost) {
  const waiting = new Map<number, Waiting>();
  /** Who waits until the first start's welcome is closed. */
  const welcomed: (() => void)[] = [];
  const noWelcome = () => welcomed.splice(0).forEach((go) => go());
  let lastId = 0;
  let now: { status: "starting" | "running"; worker: Worker; since: number; listens: Set<string> } | { status: "stopped"; why: string } = { status: "stopped", why: "" };
  let quits = 0;

  const post = (worker: Worker, m: ToWorkspace) => worker.postMessage(toLine(m));

  function start(first: boolean): void {
    const data = o.data();
    // Chats are the user's alone, whatever the folder allows.
    closeSync(openSync(data.file, "a", 0o600));
    if (process.platform !== "win32") chmodSync(data.file, 0o600);
    const worker = new Worker(o.script, { workerData: { ...data, code: o.code.get() } satisfies WorkspaceData });
    const mine = { status: "starting" as "starting" | "running", worker, since: Date.now(), listens: new Set<string>() };
    now = mine;
    let again = false;
    worker.on("message", (text: string) => {
      if (now !== mine) return;
      const m = fromLine(text) as FromWorkspace;
      switch (m.t) {
        case "ready":
          mine.status = "running";
          if (!first) o.notice("chat:reset", null);
          for (const [id, w] of waiting) post(worker, { t: "ask", id, what: w.what, arg: w.arg });
          return;
        case "chat": {
          const ev = m.ev as ChatEvent;
          if (ev.type === "part" && ev.name === "welcome" && !ev.value) noWelcome();
          return o.notice("chat:event", ev);
        }
        case "answer": {
          const w = waiting.get(m.id);
          waiting.delete(m.id);
          return m.ok ? w?.resolve(m.value) : w?.reject(new Error(m.error));
        }
        case "call":
          return void o.call(m.channel, m.arg).then(
            (value) => post(worker, { t: "answer", id: m.id, ok: true, value: value ?? null }),
            (e: unknown) => post(worker, { t: "answer", id: m.id, ok: false, error: words(e) }),
          );
        case "listen":
          return void mine.listens.add(m.channel);
        case "code":
          return void o.code.change(m.code).catch((e: unknown) => console.error(`Code's settings weren't saved: ${words(e)}`));
        case "unsaved":
          return o.unsaved(m.error);
        case "closed":
          again = m.again;
      }
    });
    worker.on("error", (e) => console.error("The chats' thread failed:", e));
    worker.on("exit", () => {
      if (now !== mine) return;
      // Whether it is still open isn't known now, and what waits for it must not be lost.
      noWelcome();
      // A command may have been done or not: the app is told, rather than it being done twice. Reading again is safe.
      for (const [id, w] of waiting) {
        if (w.what === "state" || mine.status === "starting") continue;
        waiting.delete(id);
        w.reject(new Error(translator("desktop")("host.chatsRestarted")));
      }
      quits = again ? 0 : Date.now() - mine.since < TOO_SOON_MS ? quits + 1 : 1;
      if (quits < 3) return start(false);
      const why = translator("desktop")("host.chatsFailed");
      now = { status: "stopped", why };
      for (const w of waiting.values()) w.reject(new Error(why));
      waiting.clear();
    });
  }
  start(true);

  const ask = (what: Ask["what"], arg?: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (now.status === "stopped") return reject(new Error(now.why));
      const id = ++lastId;
      waiting.set(id, { what, arg, resolve, reject });
      if (now.status === "running") post(now.worker, { t: "ask", id, what, arg });
    });

  return {
    state: () => ask("state"),
    command: (cmd: unknown) => ask("command", cmd),
    /** Done once no welcome is open, which a notice at the first start waits for: one dialog at a time. */
    async welcomed(): Promise<void> {
      const closed = new Promise<void>((resolve) => welcomed.push(resolve));
      const state = (await ask("state").catch(() => null)) as ChatState | null;
      if (state?.welcome) await closed;
    },
    /** What the main process tells its windows. */
    event(channel: string, data: unknown): void {
      if (now.status !== "stopped" && now.listens.has(channel)) post(now.worker, { t: "event", channel, data });
    },
    /** Code's settings changed in the app's own screens. */
    codeChanged(): void {
      if (now.status !== "stopped") post(now.worker, { t: "code", code: o.code.get() });
    },
    /** Done once what it keeps is saved. */
    async stop(): Promise<void> {
      if (now.status === "stopped") return;
      const { worker } = now;
      now = { status: "stopped", why: "NeuralGTR is closing." };
      for (const w of waiting.values()) w.reject(new Error(now.why));
      waiting.clear();
      const left = new Promise<void>((resolve) => worker.once("exit", () => resolve()));
      post(worker, { t: "stop" });
      const timer = setTimeout(() => void worker.terminate(), STOP_MS);
      await left;
      clearTimeout(timer);
    },
  };
}
