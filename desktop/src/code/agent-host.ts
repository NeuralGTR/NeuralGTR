/**
 * The main-process side of the agent host (docs/product/agent-host.md): Code's turns and automations run in a utility
 * process (web/src/lib/agent/node/host-main.ts, bundled by scripts/build-agent.mjs), started with the app, not in the
 * window. This side starts it, passes the window's protocol commands in and
 * its events out to every app window, and answers its tool calls with the same handlers and checks as the window's
 * (`callFromHost`, an allowlist). It also keeps the window's This-device provider connections for it, encrypted with
 * the OS keychain (`safeStorage`), so model calls work without the window.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, Notification, app, ipcMain, safeStorage, utilityProcess, type UtilityProcess } from "electron";

import { isAppUrl } from "../policy.js";
import { callFromHost, fromApp } from "./host.js";

type Result = { ok: true; value: unknown } | { ok: false; error: string };
type FromHost =
  | ({ t: "reply"; id: number } & Result)
  | { t: "event"; ev: unknown }
  | { t: "call"; id: number; channel: string; arg: unknown }
  | { t: "rules"; projectId: string; kind: string; rules: string[] };

const here = path.dirname(fileURLToPath(import.meta.url));
/** A This-device connection list is a few KB; anything far bigger isn't one. */
const MAX_PROVIDERS = 200_000;

function hostScript(): string {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "agent-host") : path.join(here, "..", "..", "build", "agent-host");
  return path.join(dir, "host.cjs");
}

const providersFile = () => path.join(app.getPath("userData"), "code-providers.bin");

function loadProviders(): string | null {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(readFileSync(providersFile()));
  } catch {
    return null;
  }
}

function saveProviders(value: string | null): void {
  try {
    // Without the keychain they aren't written down; the host keeps them in memory until the app quits.
    if (!value) rmSync(providersFile(), { force: true });
    else if (safeStorage.isEncryptionAvailable()) writeFileSync(providersFile(), safeStorage.encryptString(value), { mode: 0o600 });
  } catch {
    // kept in memory
  }
}

/** The parts of the host's events the main process reads (web/src/lib/agent/protocol.ts HostEvent). */
type Seen =
  | { type: "sessions.loaded"; sessions: { id: string; title: string }[] }
  | { type: "session.put"; session: { id: string; title: string } }
  | { type: "session.changed"; id: string; change: { title?: string } }
  | { type: "session.deleted"; id: string }
  | { type: "run.changed"; id: string; run: { pending: unknown } | null }
  | { type: "automations.changed"; automations: { enabled: boolean }[] };

/** What keeps the app running without a window (src/lifecycle.ts). */
export interface Work {
  running: number;
  automations: number;
}

const broadcast = (channel: string, data: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send(channel, data);
};

/**
 * `onWork` hears how many turns run and automations are on; `openWindow` opens the app's window (a notification's
 * click). The host starts right away, so automations run from launch, before Code is opened.
 */
export function installAgentHost(server: { origin: string; token: string }, onWork: (w: Work) => void, openWindow: () => void): { stop: () => void } {
  let child: UtilityProcess | null = null;
  const running = new Set<string>();
  const waitingShown = new Set<string>();
  const titles = new Map<string, string>();
  let automationsOn = 0;
  const report = () => onWork({ running: running.size, automations: automationsOn });

  // A turn that waits for an answer with no window open: a system notification says so (once per wait).
  const noticeWaiting = (id: string, waiting: boolean) => {
    if (!waiting) return void waitingShown.delete(id);
    if (waitingShown.has(id) || BrowserWindow.getAllWindows().length || !Notification.isSupported()) return;
    waitingShown.add(id);
    const n = new Notification({ title: "Code is waiting for you", body: `“${titles.get(id) ?? "A session"}” needs your answer before it can go on.` });
    n.on("click", openWindow);
    n.show();
  };

  const seen = (ev: Seen) => {
    switch (ev.type) {
      case "sessions.loaded":
        for (const x of ev.sessions) titles.set(x.id, x.title);
        return;
      case "session.put":
        return void titles.set(ev.session.id, ev.session.title);
      case "session.changed":
        if (ev.change.title) titles.set(ev.id, ev.change.title);
        return;
      case "session.deleted":
        return void titles.delete(ev.id);
      case "run.changed":
        if (ev.run) running.add(ev.id);
        else running.delete(ev.id);
        noticeWaiting(ev.id, !!ev.run?.pending);
        return report();
      case "automations.changed":
        automationsOn = ev.automations.filter((a) => a.enabled).length;
        return report();
    }
  };
  let stopping = false;
  let nextId = 0;
  let providers = loadProviders();
  const waiting = new Map<number, (r: Result) => void>();

  function start(): UtilityProcess {
    if (child) return child;
    const script = hostScript();
    if (!existsSync(script)) throw new Error(`The agent host isn't built (${script}). Run \`npm run build\` in desktop/.`);
    // Its environment starts empty, like the web server's: it needs nothing from the app's.
    const proc = utilityProcess.fork(script, [], { env: {}, serviceName: "NeuralGTR agent host", stdio: "pipe" });
    proc.stdout?.on("data", (d: Buffer) => process.stdout.write(`[agent] ${d}`));
    proc.stderr?.on("data", (d: Buffer) => process.stderr.write(`[agent] ${d}`));
    proc.on("message", (m: FromHost) => {
      switch (m.t) {
        case "reply": {
          const done = waiting.get(m.id);
          waiting.delete(m.id);
          done?.(m.ok ? { ok: true, value: m.value } : { ok: false, error: m.error });
          return;
        }
        case "event":
          seen(m.ev as Seen);
          return broadcast("agent:event", m.ev);
        case "rules":
          return broadcast("agent:rules", { projectId: m.projectId, kind: m.kind, rules: m.rules });
        case "call":
          void callFromHost(m.channel, m.arg).then((r) => proc.postMessage({ t: "called", id: m.id, ...r }));
          return;
      }
    });
    proc.on("exit", () => {
      child = null;
      running.clear();
      waitingShown.clear();
      report();
      for (const done of waiting.values()) done({ ok: false, error: "The agent host stopped. Send the message again." });
      waiting.clear();
      // Its turns ended with it; windows take a fresh snapshot from a new one, which also starts automations again.
      if (!stopping) {
        broadcast("agent:reset", null);
        void ask({ t: "snapshot" });
      }
    });
    proc.postMessage({ t: "init", origin: server.origin, token: server.token, dir: app.getPath("userData"), providers });
    child = proc;
    return proc;
  }

  const ask = (msg: { t: "command"; cmd: unknown } | { t: "snapshot" }) =>
    new Promise<Result>((resolve) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      start().postMessage({ ...msg, id });
    });

  // Every call is checked to come from the app's own page, like Code's other calls.
  const handle = (channel: string, fn: (arg: Record<string, unknown>) => Promise<Result>) =>
    ipcMain.handle(channel, async (e, arg: unknown) => {
      fromApp(e);
      try {
        return await fn((arg && typeof arg === "object" ? arg : {}) as Record<string, unknown>);
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

  handle("agent:command", async (cmd) => (typeof cmd.type === "string" ? ask({ t: "command", cmd }) : { ok: false, error: "Not a command." }));
  handle("agent:snapshot", async () => ask({ t: "snapshot" }));
  handle("agent:config", async (config) => {
    start().postMessage({ t: "config", config });
    return { ok: true, value: true };
  });
  handle("agent:providers", async (a) => {
    const value = typeof a.value === "string" && a.value.length <= MAX_PROVIDERS ? a.value : null;
    if (value === providers) return { ok: true, value: true };
    providers = value;
    saveProviders(value);
    child?.postMessage({ t: "providers", value });
    return { ok: true, value: true };
  });

  // Started now, so saved automations run from launch.
  void ask({ t: "snapshot" });

  return {
    stop: () => {
      stopping = true;
      child?.kill();
    },
  };
}
