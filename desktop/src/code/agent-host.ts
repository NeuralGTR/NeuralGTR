/**
 * The main-process side of the agent host (docs/product/agent-host.md): Code's turns and automations run in a utility
 * process (web/src/lib/agent/node/host-main.ts, bundled by scripts/build-agent.mjs), started with the app, not in the
 * window. This side starts it, passes the window's protocol commands in and
 * its events out to every app window, and answers its tool calls with the same handlers and checks as the window's
 * (`callFromHost`, an allowlist). It also keeps the window's This-device keys (provider connections and search backend,
 * device-keys.ts), encrypted with the OS keychain (`safeStorage`): the window reads them from here instead of its own
 * Local Storage, which is plain text on disk, and model calls work without the window. And the paired phones
 * (docs/product/phone.md): their keys are kept here, encrypted the same way, and the host connects them.
 */

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, Notification, app, dialog, ipcMain, safeStorage, shell, utilityProcess, type UtilityProcess } from "electron";

import { accountRequest, browserLinkKey, signedInService, watchAccount } from "../account.js";
import { appendLog } from "../log-file.js";
import { networkChildEnv } from "../network-electron.js";
import { isAppUrl } from "../policy.js";
import { deviceKeysFrom, parseDeviceKeys, serializeDeviceKeys, type DeviceKeys } from "./device-keys.js";
import { mainLogFile, useDiagnostics } from "../troubleshooting.js";
import { callFromHost, callFromRemote, fromApp } from "./host.js";

type Result = { ok: true; value: unknown } | { ok: false; error: string };
type FromHost =
  | ({ t: "reply"; id: number } & Result)
  | { t: "event"; ev: unknown }
  | { t: "call"; id: number; channel: string; arg: unknown }
  | { t: "rules"; projectId: string; rules: string[] }
  | { t: "paired"; pairing: Pairing }
  | { t: "phone-push"; id: string; push: unknown }
  | { t: "lobby-offer"; offer: { room: string; desktopKey: string } | null }
  | { t: "lobby-ask"; id: number; name: string; code: string }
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
  /** web/src/lib/pairing/pairing.ts PushTarget: the phone's push subscription and the pairing's VAPID key. */
  push?: PushTarget;
}
interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
  vapid: { publicKey: string; privateKey: string };
}
/** web/src/lib/pairing/pairing.ts MAX_PHONES */
const MAX_PHONES = 10;

const here = path.dirname(fileURLToPath(import.meta.url));

function hostScript(): string {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "agent-host") : path.join(here, "..", "..", "build", "agent-host");
  return path.join(dir, "host.cjs");
}

const providersFile = () => path.join(app.getPath("userData"), "code-providers.bin");

function loadDeviceKeys(): DeviceKeys {
  try {
    if (!safeStorage.isEncryptionAvailable()) return deviceKeysFrom(null);
    return parseDeviceKeys(safeStorage.decryptString(readFileSync(providersFile())));
  } catch {
    return deviceKeysFrom(null);
  }
}

function saveDeviceKeys(keys: DeviceKeys): void {
  try {
    // Without the keychain they aren't written down; the host keeps them in memory until the app quits, and the window
    // keeps its own copy in Local Storage (web/src/lib/desktop/device-keys.ts).
    const value = serializeDeviceKeys(keys);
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
  const push = asPushTarget(x.push);
  return { id: x.id, name: x.name, relay: x.relay, room: x.room, key: x.key, createdAt: typeof x.createdAt === "number" ? x.createdAt : 0, access, ...(push ? { push } : {}) };
}

function asPushTarget(v: unknown): PushTarget | null {
  const t = v as Partial<PushTarget> | null | undefined;
  const str = (x: unknown) => typeof x === "string" && x.length > 0 && x.length < 2048;
  if (!t || !str(t.endpoint) || !str(t.p256dh) || !str(t.auth) || !t.vapid || !str(t.vapid.publicKey) || !str(t.vapid.privateKey)) return null;
  return { endpoint: t.endpoint!, p256dh: t.p256dh!, auth: t.auth!, vapid: { publicKey: t.vapid.publicKey, privateKey: t.vapid.privateKey } };
}

const listedFile = () => path.join(app.getPath("userData"), "computer-listed.txt");
const computerIdFile = () => path.join(app.getPath("userData"), "computer-id.txt");

/** Whether the person chose to list this computer in their account (Settings -> Code -> Phones and browsers). Off by default. */
function loadListed(): boolean {
  try {
    return readFileSync(listedFile(), "utf8").trim() === "on";
  } catch {
    return false;
  }
}

/** This computer's own random id in the account's list, made once. */
function computerId(): string {
  try {
    const id = readFileSync(computerIdFile(), "utf8").trim();
    if (/^[A-Za-z0-9_-]{8,64}$/.test(id)) return id;
  } catch {
    // made below
  }
  const id = randomBytes(16).toString("base64url");
  writeFileSync(computerIdFile(), id);
  return id;
}

const computerName = () => hostname().replace(/\.local$/, "").slice(0, 60);

/**
 * The native question for a browser that asked through the account (docs/product/remote.md#pairing-through-your-account):
 * the access the person gives it, or null. The page can't answer it: it's this process's own dialog.
 */
async function approveBrowser(name: string, code: string): Promise<Access | null> {
  const buttons = ["Don't allow", "Full control", "Answer and steer", "Watch only"];
  const answers: (Access | null)[] = [null, "full", "steer", "watch"];
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: `Let “${name}” use NeuralGTR Code on this computer?`,
    detail:
      `A browser signed in to your NeuralGTR account asked to connect. Allow it only if you just asked from it, and check that it shows the code ${code}.\n\n` +
      "Full control starts sessions and turns in your projects. Answer and steer only answers and steers turns started here. " +
      "Computer access, the sandbox and project hooks always ask here. You can remove it in Settings → Code → Phones and browsers.",
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return answers[response] ?? null;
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
const shown = (p: Pairing) => ({ id: p.id, name: p.name, relay: p.relay, createdAt: p.createdAt, access: p.access, notifications: !!p.push });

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
  const titles = new Map<string, string>();
  let automationsOn = 0;
  const report = () => onWork({ running: running.size, automations: automationsOn });

  // Attention (docs/product/desktop.md#attention): a session that needs an answer or finished, while no window of the
  // app is in front, gets a system notification and a sound, each as Settings → Code says (sent with the page's config;
  // both on until it is). The web app's twin is web/src/lib/agent/attention.ts.
  let attention = { sound: true, notify: true };
  const started = new Map<string, number>();
  const waitingShown = new Set<string>();
  const announce = (kind: "waiting" | "finished", session: string, title: string, body: string) => {
    if (BrowserWindow.getFocusedWindow()) return;
    // Phones that turned notifications on (docs/product/phone.md#notifications), whatever this computer's own settings.
    child?.postMessage({ t: "push", message: { kind, session, title, body } });
    if (attention.notify && Notification.isSupported()) {
      const n = new Notification({ title, body, silent: !attention.sound });
      n.on("click", openWindow);
      n.show();
    } else if (attention.sound) shell.beep();
  };
  const noticeRun = (id: string, run: { pending: unknown } | null) => {
    const name = titles.get(id) ?? "A session";
    if (run) {
      if (!started.has(id)) started.set(id, Date.now());
      if (!run.pending) return void waitingShown.delete(id);
      if (waitingShown.has(id)) return;
      waitingShown.add(id);
      return announce("waiting", id, "Code is waiting for you", `“${name}” needs your answer before it can go on.`);
    }
    waitingShown.delete(id);
    if (!started.delete(id)) return;
    announce("finished", id, "Code finished", `“${name}” is done and waiting for your next message.`);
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
        noticeRun(ev.id, ev.run ?? null);
        return report();
      case "automations.changed":
        automationsOn = ev.automations.filter((a) => a.enabled).length;
        return report();
    }
  };
  let stopping = false;
  let nextId = 0;
  let keys = loadDeviceKeys();
  const waiting = new Map<number, (r: Result) => void>();
  let phones = loadPhones();
  // Pairing through the account: the host keeps an offer open on the signed-in service; it is listed there under this
  // computer's id, again after a rotated session (the old row went with the old session) and gone when signed out.
  let listed = loadListed();
  let offer: { room: string; desktopKey: string } | null = null;
  const lobbyRelay = () => (listed && safeStorage.isEncryptionAvailable() ? signedInService() : null);
  const publish = () => {
    const id = computerId();
    if (!offer || !lobbyRelay()) return void accountRequest("DELETE", `/api/account/computers?id=${id}`);
    void accountRequest("PUT", "/api/account/computers", { id, name: computerName(), platform: process.platform, room: offer.room, key: offer.desktopKey });
  };
  const syncLobby = () => {
    child?.postMessage({ t: "lobby", relay: lobbyRelay() });
    publish();
  };
  watchAccount(syncLobby);
  // The extension pairs through the account while the app is signed in (docs/product/browser-extension.md#through-your-account).
  // Fetched again on every sign-in change; a late answer for an earlier sign-in is dropped.
  let browserKey: string | null = null;
  let keyAsk = 0;
  const syncBrowserKey = () => {
    const n = ++keyAsk;
    void browserLinkKey().then((key) => {
      if (n !== keyAsk) return;
      browserKey = key;
      child?.postMessage({ t: "browser-account", key });
      // Signed in but the service didn't answer (offline at start): ask again in a minute.
      if (!key && signedInService()) setTimeout(() => n === keyAsk && syncBrowserKey(), 60_000).unref();
    });
  };
  watchAccount(syncBrowserKey);
  syncBrowserKey();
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
    // Its environment starts empty, like the web server's: it needs nothing from the app's but the network settings.
    const proc = utilityProcess.fork(script, [], { env: networkChildEnv(), serviceName: "NeuralGTR agent host", stdio: "pipe" });
    proc.stdout?.on("data", (d: Buffer) => process.stdout.write(`[agent] ${d}`));
    proc.stderr?.on("data", (d: Buffer) => {
      process.stderr.write(`[agent] ${d}`);
      appendLog(mainLogFile(), "info", `[agent] ${d}`);
    });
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
          return broadcast("agent:rules", { projectId: m.projectId, rules: m.rules });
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
        case "phone-push": {
          const push = m.push === null ? null : asPushTarget(m.push);
          if (m.push !== null && !push) return;
          const at = phones.findIndex((p) => p.id === m.id);
          if (at < 0) return;
          const next: Pairing = { ...phones[at] };
          if (push) next.push = push;
          else delete next.push;
          try {
            setPhones(phones.with(at, next));
          } catch (e) {
            console.error(`The phone's notification setting couldn't be saved: ${e instanceof Error ? e.message : String(e)}`);
          }
          return;
        }
        case "lobby-offer":
          offer = m.offer;
          return publish();
        case "lobby-ask": {
          // A full list answers no without asking; the host asks again only for a new offer.
          const answer = phones.length >= MAX_PHONES ? Promise.resolve(null) : approveBrowser(m.name.slice(0, 60), m.code.slice(0, 7));
          void answer.then((value) => proc.postMessage({ t: "called", id: m.id, ok: true, value }));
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
    // Session logs (docs/product/agent-host.md#session-logs) stay behind NEURALGTR_SESSION_LOG until they are the default.
    proc.postMessage({ t: "init", origin: server.origin, token: server.token, dir: app.getPath("userData"), providers: keys.providers, search: keys.search, phones, sessionLog: process.env.NEURALGTR_SESSION_LOG === "1" });
    proc.postMessage({ t: "lobby", relay: lobbyRelay() });
    proc.postMessage({ t: "browser-account", key: browserKey });
    child = proc;
    return proc;
  }

  const ask = (msg: { t: "command"; cmd: unknown } | { t: "snapshot" } | { t: "pair"; relay: string; access: Access } | { t: "diagnose"; ask: unknown }) =>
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
    const a = (config.settings as { attention?: { sound?: unknown; notify?: unknown } } | undefined)?.attention;
    if (a) attention = { sound: a.sound !== false, notify: a.notify !== false };
    start().postMessage({ t: "config", config });
    return { ok: true, value: true };
  });
  // The window's This-device keys: read when it opens (with whether the keychain keeps them), written on every change.
  handle("agent:providers-get", async () => ({ ok: true, value: { ...keys, keychain: safeStorage.isEncryptionAvailable() } }));
  handle("agent:providers", async (a) => {
    const next = deviceKeysFrom({ providers: a.value, search: a.search });
    if (next.providers === keys.providers && next.search === keys.search) return { ok: true, value: true };
    saveDeviceKeys(next);
    keys = next;
    child?.postMessage({ t: "providers", value: keys.providers, search: keys.search });
    return { ok: true, value: true };
  });

  handle("phone:list", async () => {
    let relay = "";
    try {
      relay = readFileSync(relayFile(), "utf8").trim().slice(0, 300);
    } catch {
      // never paired: the field starts empty
    }
    const keychain = safeStorage.isEncryptionAvailable();
    return { ok: true, value: { phones: phones.map(shown), relay, keychain, listed, account: signedInService() } };
  });
  handle("phone:pair", async (a) => {
    if (typeof a.relay !== "string" || a.relay.length > 300) return { ok: false, error: "Give the relay's address." };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: "Pairing a phone needs the system keychain, which isn't available." };
    if (phones.length >= MAX_PHONES) return { ok: false, error: `You can pair up to ${MAX_PHONES} phones. Remove one first.` };
    const access = ACCESS.find((x) => x === a.access) ?? "watch";
    const r = await ask({ t: "pair", relay: a.relay, access });
    if (r.ok) writeFileSync(relayFile(), a.relay.trim());
    return r;
  });
  // Code -> Your computers: list this computer in the account the app is signed in to, for browsers to ask from.
  handle("phone:set-listed", async (a) => {
    listed = a.on === true;
    writeFileSync(listedFile(), listed ? "on" : "off");
    syncLobby();
    return { ok: true, value: true };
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
    setPhones(phones.map((x) => (x === p ? { ...p, name, access: asked ?? p.access } : x)));
    return { ok: true, value: true };
  });
  handle("phone:remove", async (a) => {
    setPhones(phones.filter((x) => x.id !== a.id));
    return { ok: true, value: true };
  });

  // Started now, so saved automations run from launch.
  void ask({ t: "snapshot" });

  // Help → Troubleshooting asks the host for its state, a profile or a report (docs/operations/troubleshooting.md).
  useDiagnostics((d) => ask({ t: "diagnose", ask: d }));

  return {
    stop: () => {
      stopping = true;
      child?.kill();
    },
  };
}
