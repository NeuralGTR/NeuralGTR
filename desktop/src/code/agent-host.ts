/**
 * The main-process side of the agent host (docs/product/agent-host.md): Code's turns and automations run in a utility
 * process (web/src/lib/agent/node/host-main.ts, bundled by scripts/build-agent.mjs), started with the app, not in the
 * window. This side starts it, passes the window's protocol commands in and
 * its events out to every app window, and answers its tool calls with the same handlers and checks as the window's
 * (`callFromHost`, an allowlist). It also keeps the window's This-device provider connections for it, encrypted with
 * the OS keychain (`safeStorage`), so model calls work without the window, and the paired phones
 * (docs/product/phone.md): their keys are kept here, encrypted the same way, and the host connects them.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, Notification, app, ipcMain, safeStorage, utilityProcess, type UtilityProcess } from "electron";

import { isAppUrl } from "../policy.js";
import { callFromHost, callFromRemote, fromApp } from "./host.js";

type Result = { ok: true; value: unknown } | { ok: false; error: string };
type FromHost =
  | ({ t: "reply"; id: number } & Result)
  | { t: "event"; ev: unknown }
  | { t: "call"; id: number; channel: string; arg: unknown }
  | { t: "rules"; projectId: string; kind: string; rules: string[] }
  | { t: "paired"; pairing: Pairing }
  | { t: "remote-call"; id: number; channel: string; arg: unknown };

/** web/src/lib/pairing/pairing.ts Access. */
type Access = "watch" | "steer" | "full";
const ACCESS: readonly Access[] = ["watch", "steer", "full"];
/** A paired device (web/src/lib/pairing/pairing.ts PhonePairing). `key` never goes to the window. */
interface Pairing {
  id: string;
  name: string;
  relay: string;
  room: string;
  key: string;
  createdAt: number;
  access: Access;
}
/** web/src/lib/pairing/pairing.ts MAX_PHONES */
const MAX_PHONES = 10;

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

const phonesFile = () => path.join(app.getPath("userData"), "phone-pairings.bin");
/** The relay address last used, so the field starts with it (not a secret). */
const relayFile = () => path.join(app.getPath("userData"), "phone-relay.txt");

/** A stored or new pairing, checked; pairings saved before access levels keep what they had (canAct: steer, else watch). */
function asPairing(p: unknown): Pairing | null {
  const x = p as (Partial<Pairing> & { canAct?: unknown }) | null;
  if (!x || typeof x.id !== "string" || typeof x.name !== "string" || typeof x.relay !== "string" || typeof x.room !== "string" || typeof x.key !== "string") return null;
  const access: Access = x.access && ACCESS.includes(x.access) ? x.access : x.canAct === true ? "steer" : "watch";
  return { id: x.id, name: x.name, relay: x.relay, room: x.room, key: x.key, createdAt: typeof x.createdAt === "number" ? x.createdAt : 0, access };
}

/**
 * Whether this build offers full access (docs/product/remote.md): while remote control is being built it is behind
 * NEURALGTR_REMOTE_CODE=on at build time (scripts/build-info.mjs), and always on in development.
 */
function fullAccessOffered(): boolean {
  if (!app.isPackaged) return true;
  try {
    return (JSON.parse(readFileSync(path.join(here, "..", "build-info.json"), "utf8")) as { remoteCode?: boolean }).remoteCode === true;
  } catch {
    return false;
  }
}

function loadPhones(): Pairing[] {
  try {
    if (!safeStorage.isEncryptionAvailable()) return [];
    const list = JSON.parse(safeStorage.decryptString(readFileSync(phonesFile()))) as unknown;
    return Array.isArray(list) ? list.map(asPairing).filter((p): p is Pairing => p !== null).slice(0, MAX_PHONES) : [];
  } catch {
    return [];
  }
}

/** Throws when the keychain can't keep them: a phone's key is never written down in the clear. */
function savePhones(list: Pairing[]): void {
  if (!list.length) return rmSync(phonesFile(), { force: true });
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Pairing a phone needs the system keychain, which isn't available.");
  writeFileSync(phonesFile(), safeStorage.encryptString(JSON.stringify(list)), { mode: 0o600 });
}

/** What the window sees of a pairing: everything but the key. */
const shown = (p: Pairing) => ({ id: p.id, name: p.name, relay: p.relay, createdAt: p.createdAt, access: p.access });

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
  let phones = loadPhones();
  const setPhones = (list: Pairing[]) => {
    savePhones(list);
    phones = list;
    child?.postMessage({ t: "phones", list });
    broadcast("phone:changed", list.map(shown));
  };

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
        case "paired": {
          const pairing = asPairing(m.pairing);
          if (!pairing) return;
          try {
            setPhones([...phones, pairing].slice(-MAX_PHONES));
            broadcast("phone:paired", shown(pairing));
          } catch (e) {
            broadcast("phone:paired", { error: e instanceof Error ? e.message : String(e) });
          }
          return;
        }
        case "call":
          void callFromHost(m.channel, m.arg).then((r) => proc.postMessage({ t: "called", id: m.id, ...r }));
          return;
        case "remote-call":
          void callFromRemote(m.channel, m.arg).then((r) => proc.postMessage({ t: "called", id: m.id, ...r }));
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
    proc.postMessage({ t: "init", origin: server.origin, token: server.token, dir: app.getPath("userData"), providers, phones });
    child = proc;
    return proc;
  }

  const ask = (msg: { t: "command"; cmd: unknown } | { t: "snapshot" } | { t: "pair"; relay: string; access: Access }) =>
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

  handle("phone:list", async () => {
    let relay = "";
    try {
      relay = readFileSync(relayFile(), "utf8").trim().slice(0, 300);
    } catch {
      // never paired: the field starts empty
    }
    return { ok: true, value: { phones: phones.map(shown), relay, keychain: safeStorage.isEncryptionAvailable(), full: fullAccessOffered() } };
  });
  handle("phone:pair", async (a) => {
    if (typeof a.relay !== "string" || a.relay.length > 300) return { ok: false, error: "Give the relay's address." };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: "Pairing a phone needs the system keychain, which isn't available." };
    if (phones.length >= MAX_PHONES) return { ok: false, error: `You can pair up to ${MAX_PHONES} phones. Remove one first.` };
    const access = ACCESS.find((x) => x === a.access) ?? "watch";
    if (access === "full" && !fullAccessOffered()) return { ok: false, error: "Full control isn't available in this version yet." };
    const r = await ask({ t: "pair", relay: a.relay, access });
    if (r.ok) writeFileSync(relayFile(), a.relay.trim());
    return r;
  });
  handle("phone:cancel", async () => {
    child?.postMessage({ t: "pair-cancel" });
    return { ok: true, value: true };
  });
  handle("phone:set", async (a) => {
    const p = phones.find((x) => x.id === a.id);
    if (!p) return { ok: false, error: "That phone isn't paired." };
    const name = typeof a.name === "string" && a.name.trim() ? a.name.trim().slice(0, 60) : p.name;
    const asked = ACCESS.find((x) => x === a.access);
    if (asked === "full" && !fullAccessOffered()) return { ok: false, error: "Full control isn't available in this version yet." };
    setPhones(phones.map((x) => (x === p ? { ...p, name, access: asked ?? p.access } : x)));
    return { ok: true, value: true };
  });
  handle("phone:remove", async (a) => {
    setPhones(phones.filter((x) => x.id !== a.id));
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
