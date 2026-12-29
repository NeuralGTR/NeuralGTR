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

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, Notification, app, dialog, ipcMain, shell, utilityProcess, type UtilityProcess } from "electron";
import { keychainAvailable, readSealed, writeSealed } from "../keychain.js";

import { attentionWatcher } from "@/lib/agent/attention";
import type { RunView } from "@/lib/agent/protocol";
import { decodeDeviceConnections } from "@/lib/models/providers";
import { LISTED_BEAT_MS } from "@/lib/pairing/computers";
import {
  ACCESS_LEVELS as ACCESS,
  ACCOUNT_TRUSTS,
  MAX_PHONES,
  addPairing,
  lobbyDecision,
  type Access,
  type AccountTrust,
  type PhonePairing as Pairing,
  cleanPairing,
  cleanPushTarget,
  pairingGroup,
  pairingUse,
} from "@/lib/pairing/pairing";
import { cleanGuestTerms, MAX_GUESTS } from "@/lib/pairing/guests";

import { accountRequest, accountService, browserLinkKey, signedInService, watchAccount } from "../account.js";
import { appendLog } from "../log-file.js";
import { withGateway } from "../local-models.js";
import { networkChildEnv } from "../network-electron.js";
import { tellUnread, tellUnsaved } from "../unsaved.js";
import { isAppUrl, systemEnv } from "../policy.js";
import { deviceKeysFrom, parseDeviceKeys, serializeDeviceKeys, type DeviceKeys } from "./device-keys.js";
import { mainLogFile, useDiagnostics } from "../troubleshooting.js";
import { computerId, computerName } from "./this-computer.js";
import { anywhereFrom, approveModels, awakeKeeper, connectedNotice, loadAnywhere, saveAnywhere } from "./local-anywhere.js";
import { browserTools } from "./browser.js";
import { callFromHost, callFromRemote, fromApp } from "./host.js";
import { appLocale, onAppLocale } from "../app-locale.js";
import { translator } from "../i18n.js";

const say = translator("desktop.dialogs", appLocale);
const t = translator("desktop", appLocale);
const tw = translator("anywhere", appLocale);

type Result = { ok: true; value: unknown } | { ok: false; error: string };
type FromHost =
  | ({ t: "reply"; id: number } & Result)
  | { t: "event"; ev: unknown }
  | { t: "call"; id: number; channel: string; arg: unknown }
  | { t: "rules"; projectId: string; rules: string[] }
  | { t: "paired"; pairing: Pairing }
  | { t: "phone-push"; id: string; push: unknown }
  | { t: "unsaved"; error: string | null }
  | { t: "unread"; what: "sessions" | "automations"; ids: string[]; where: string }
  | { t: "lobby-offer"; offer: { room: string; desktopKey: string } | null }
  | { t: "lobby-ask"; id: number; name: string; code: string; use?: unknown }
  | { t: "anywhere"; working: number }
  | { t: "remote-call"; id: number; channel: string; arg: unknown };


// The main process is one bundle, dist/main.js (scripts/build-main.mjs), so this is dist/.
const here = path.dirname(fileURLToPath(import.meta.url));

function hostScript(): string {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "agent-host") : path.join(here, "..", "build", "agent-host");
  return path.join(dir, "host.cjs");
}

const providersFile = () => path.join(app.getPath("userData"), "code-providers.bin");

async function loadDeviceKeys(): Promise<DeviceKeys> {
  const text = await readSealed(providersFile());
  return text === null ? deviceKeysFrom(null) : parseDeviceKeys(text);
}

/** The window's This-device keys: the kept ones at launch, then what the window says. */
let keys: DeviceKeys = deviceKeysFrom(null);

/** Which keys typed for this device there are, by their providers' names: never a key, nor an address, which may have one in it. */
export function deviceKeyNames(): { providers: string[]; search: boolean } {
  return { providers: decodeDeviceConnections(keys.providers).map((c) => (URL.canParse(c.label) ? new URL(c.label).host : c.label)), search: !!keys.search };
}

/** Why the keychain doesn't have the newest keys, null when it has them. The native app's host asks (src/app-host/held-keys.ts). */
let unsealed: Promise<string | null> = Promise.resolve(null);
export const deviceKeysUnsealed = (): Promise<string | null> => unsealed;

function saveDeviceKeys(keys: DeviceKeys): void {
  // Without the keychain they aren't written down; the host keeps them in memory until the app quits, and the window
  // keeps its own copy in Local Storage (web/src/lib/desktop/device-keys.ts).
  const value = serializeDeviceKeys(keys);
  if (value && !keychainAvailable()) return void (unsealed = Promise.resolve("The system keychain isn't available."));
  // On failure, kept in memory.
  unsealed = writeSealed(providersFile(), value || null).then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e)));
}

const phonesFile = () => path.join(app.getPath("userData"), "phone-pairings.bin");
/** The relay address last used, so the field starts with it (not a secret). */
const relayFile = () => path.join(app.getPath("userData"), "phone-relay.txt");

const listedFile = () => path.join(app.getPath("userData"), "computer-listed.txt");
/**
 * Whether this computer lists itself in the account it's signed in to (Settings -> Code -> Phones and browsers). On
 * until the person turns it off: a browser of the same account can then ask to continue its Code sessions, and the
 * computer still asks in a native dialog before that browser gets anything (docs/product/remote.md).
 */
function loadListed(): boolean {
  try {
    return readFileSync(listedFile(), "utf8").trim() !== "off";
  } catch {
    return true;
  }
}

const trustFile = () => path.join(app.getPath("userData"), "account-browsers.txt");
/**
 * What a browser signed in to the same account gets without asking (docs/product/remote.md#asking-once): `ask` until
 * the person ticks "Don't ask again" in the question or picks a level in Settings -> Code -> Phones and browsers.
 */
function loadTrust(): AccountTrust {
  try {
    const v = readFileSync(trustFile(), "utf8").trim();
    return ACCOUNT_TRUSTS.find((x) => x === v) ?? "ask";
  } catch {
    return "ask";
  }
}

/**
 * The native question for a browser that asked through the account (docs/product/remote.md#pairing-through-your-account):
 * the access the person gives it, or null. The page can't answer it: it's this process's own dialog.
 */
async function approveBrowser(name: string, code: string): Promise<{ access: Access; remember: boolean } | null> {
  const buttons = [say("dontAllow"), say("browserFull"), say("browserSteer"), say("browserWatch")];
  const answers: (Access | null)[] = [null, "full", "steer", "watch"];
  const { response, checkboxChecked } = await dialog.showMessageBox({
    type: "question",
    message: say("browserMessage", { name }),
    detail: say("browserDetail", { code }),
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    checkboxLabel: say("browserRemember"),
    checkboxChecked: false,
  });
  const access = answers[response] ?? null;
  return access ? { access, remember: checkboxChecked } : null;
}

async function loadPhones(): Promise<Pairing[]> {
  try {
    const text = await readSealed(phonesFile());
    if (text === null) return [];
    const list = JSON.parse(text) as unknown;
    return Array.isArray(list) ? list.map(cleanPairing).filter((p): p is Pairing => p !== null).slice(0, 2 * MAX_PHONES) : [];
  } catch {
    return [];
  }
}

/** Throws when the keychain can't keep them: a phone's key is never written down in the clear. */
function savePhones(list: Pairing[]): void {
  if (list.length && !keychainAvailable()) throw new Error(t("host.pairingKeychain"));
  // On failure the pairings last until the app quits.
  void writeSealed(phonesFile(), list.length ? JSON.stringify(list) : null).catch((e: unknown) => console.error("Couldn't save the phone pairings:", e));
}

/** What the window sees of a pairing: everything but the key. */
const shown = (p: Pairing) => ({ id: p.id, name: p.name, relay: p.relay, createdAt: p.createdAt, access: p.access, notifications: !!p.push, use: pairingUse(p), ...(p.guest ? { guest: p.guest } : {}) });

/** The parts of the host's events the main process reads (web/src/lib/agent/protocol.ts HostEvent). */
type Seen =
  | { type: "sessions.loaded"; sessions: { id: string; title: string }[] }
  | { type: "session.put"; session: { id: string; title: string } }
  | { type: "session.changed"; id: string; change: { title?: string } }
  | { type: "session.deleted"; id: string }
  | { type: "run.changed"; id: string; run: RunView | null }
  | { type: "automations.changed"; automations: { enabled: boolean }[] };

/** What keeps the app running without a window (src/lifecycle.ts). */
export interface Work {
  running: number;
  automations: number;
  /** Local Anywhere is on and a browser is paired for it. */
  sharing: boolean;
}

const broadcast = (channel: string, data: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) if (isAppUrl(w.webContents.getURL())) w.webContents.send(channel, data);
};

/** How long quitting waits for the agent host's last saves. */
const CLOSE_MS = 2_000;

/**
 * `onWork` hears how many turns run and automations are on; `openWindow` brings the session's window forward (a notification's
 * click). The host starts right away, so automations run from launch, before Code is opened.
 */
export async function installAgentHost(server: { origin: string; token: string }, onWork: (w: Work) => void, openWindow: (session?: string) => void): Promise<{ stop: () => Promise<void> }> {
  // Read before anything else here, so nothing below runs while they are still on their way.
  const [savedKeys, savedPhones] = await Promise.all([loadDeviceKeys(), loadPhones()]);
  let child: UtilityProcess | null = null;
  const running = new Set<string>();
  const titles = new Map<string, string>();
  let automationsOn = 0;
  // Local Anywhere (docs/product/local-anywhere.md): off, its browsers aren't even connected.
  let anywhere = loadAnywhere();
  let anywhereWorking = 0;
  const keepAwake = awakeKeeper();
  const sharing = () => anywhere.on && phones.some((p) => pairingUse(p) === "models");
  const served = () => (anywhere.on ? phones : phones.filter((p) => pairingUse(p) === "code"));
  const report = () => {
    onWork({ running: running.size, automations: automationsOn, sharing: sharing() });
    keepAwake(anywhereWorking > 0 || (anywhere.awake && sharing()));
  };

  // Attention (docs/product/code.md#attention): a session that needs an answer or finished, while no window of the
  // app is in front, gets a system notification and a sound, each as Settings → Code says (sent with the page's config;
  // both on until it is).
  let attention = { sound: true, notify: true };
  let watch = attentionWatcher();
  const announce = (kind: "waiting" | "finished", session: string, title: string, body: string) => {
    if (BrowserWindow.getFocusedWindow()) return;
    // Phones that turned notifications on (docs/product/phone.md#notifications), whatever this computer's own settings.
    child?.postMessage({ t: "push", message: { kind, session, title, body } });
    if (attention.notify && Notification.isSupported()) {
      const n = new Notification({ title, body, silent: !attention.sound });
      n.on("click", () => openWindow(session));
      n.show();
    } else if (attention.sound) shell.beep();
  };
  // What to announce is the agent host's and ngtr's rule too (web/src/lib/agent/attention.ts), with the same words.
  const noticeRun = (id: string, run: RunView | null) => {
    const a = watch(id, run, titles.get(id) ?? "");
    if (a) announce(a.kind, id, a.title, a.body);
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
  keys = savedKeys;
  const waiting = new Map<number, (r: Result) => void>();
  let phones = savedPhones;
  // Pairing through the account: the host keeps an offer open on the signed-in service; it is listed there under this
  // computer's id, again after a rotated session (the old row went with the old session) and gone when signed out.
  let listed = loadListed();
  let trust = loadTrust();
  const setTrust = (next: AccountTrust) => {
    trust = next;
    writeFileSync(trustFile(), next);
  };
  let offer: { room: string; desktopKey: string } | null = null;
  const lobbyRelay = () => (listed && keychainAvailable() ? signedInService() : null);
  const publish = () => {
    const id = computerId();
    if (!offer || !lobbyRelay()) return void accountRequest("DELETE", `/api/account/computers?id=${id}`);
    void accountRequest("PUT", "/api/account/computers", { id, name: computerName(), platform: process.platform, room: offer.room, key: offer.desktopKey, models: anywhere.on });
  };
  const syncLobby = () => {
    child?.postMessage({ t: "lobby", relay: lobbyRelay() });
    publish();
  };
  watchAccount(syncLobby);
  setInterval(() => offer && lobbyRelay() && publish(), LISTED_BEAT_MS).unref();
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
    child?.postMessage({ t: "phones", list: served() });
    report();
    broadcast("phone:changed", list.map(shown));
  };

  /** A browser of the same account asked for the local models: let in only while Local Anywhere is on. */
  async function letModelsIn(name: string, code: string): Promise<boolean> {
    if (!anywhere.on) return false;
    const paired = phones.filter((p) => pairingGroup(p) === "models");
    if (paired.length >= MAX_PHONES && !paired.some((p) => p.via === "account")) return false;
    if (anywhere.trust === "allow") {
      if (Notification.isSupported()) new Notification(connectedNotice(name)).show();
      return true;
    }
    const r = await approveModels(name, code);
    // Turned off while the question was open: off wins.
    if (!r.allow || !anywhere.on) return false;
    if (r.remember) {
      anywhere = { ...anywhere, trust: "allow" };
      saveAnywhere(anywhere);
    }
    return true;
  }

  function start(): UtilityProcess {
    if (child) return child;
    const script = hostScript();
    if (!existsSync(script)) throw new Error(`The agent host isn't built (${script}). Run \`npm run build\` in desktop/.`);
    // Its environment starts empty, like the web server's: it needs nothing from the app's but the network settings
    // and what Windows needs to run a program.
    const proc = utilityProcess.fork(script, [], { env: { ...systemEnv(process.env), ...networkChildEnv() }, serviceName: "NeuralGTR agent host", stdio: "pipe" });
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
          const pairing = cleanPairing(m.pairing);
          if (!pairing) return;
          try {
            setPhones(addPairing(phones, pairing));
            broadcast("phone:paired", shown(pairing));
          } catch (e) {
            broadcast("phone:paired", { error: e instanceof Error ? e.message : String(e) });
          }
          return;
        }
        case "phone-push": {
          const push = m.push === null ? null : cleanPushTarget(m.push);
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
          // Asked, let in as Settings says (with a notification, so nothing connects unseen), or turned down when the
          // list is full of pairings made from links. The host asks again only for a new offer.
          const name = m.name.slice(0, 60);
          if (m.use === "models") {
            void letModelsIn(name, m.code.slice(0, 7)).then((ok) => proc.postMessage({ t: "called", id: m.id, ok: true, value: ok ? "watch" : null }));
            return;
          }
          const decision = lobbyDecision(trust, phones.filter((p) => pairingUse(p) === "code"));
          const answer: Promise<Access | null> =
            decision.kind === "refuse"
              ? Promise.resolve(null)
              : decision.kind === "allow"
                ? Promise.resolve(decision.access)
                : approveBrowser(name, m.code.slice(0, 7)).then((r) => {
                    if (r?.remember) setTrust(r.access);
                    return r?.access ?? null;
                  });
          void answer.then((value) => {
            if (value && decision.kind === "allow" && Notification.isSupported())
              new Notification({
                title: say("browserLetIn"),
                body: say("browserLetInBody", { name }),
              }).show();
            proc.postMessage({ t: "called", id: m.id, ok: true, value });
          });
          return;
        }
        case "unsaved":
          return tellUnsaved("sessions", m.error);
        case "unread":
          return tellUnread(m.what, m.ids, m.where);
        case "anywhere":
          anywhereWorking = m.working;
          return report();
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
      anywhereWorking = 0;
      watch = attentionWatcher();
      report();
      for (const done of waiting.values()) done({ ok: false, error: t("host.agentStopped") });
      waiting.clear();
      // Its turns ended with it; windows take a fresh snapshot from a new one, which also starts automations again.
      if (!stopping) {
        broadcast("agent:reset", null);
        void ask({ t: "snapshot" });
      }
    });
    // First, so that what it says as it starts is in the user's language too.
    proc.postMessage({ t: "language", locale: appLocale() });
    // Session logs (docs/product/agent-host.md#session-logs) stay behind NEURALGTR_SESSION_LOG until they are the default.
    proc.postMessage({ t: "init", origin: server.origin, token: server.token, dir: app.getPath("userData"), providers: withGateway(keys.providers), search: keys.search, phones: served(), computer: { name: computerName(), platform: process.platform }, sessionLog: process.env.NEURALGTR_SESSION_LOG === "1", browser: browserTools() });
    proc.postMessage({ t: "lobby", relay: lobbyRelay() });
    proc.postMessage({ t: "browser-account", key: browserKey });
    child = proc;
    return proc;
  }

  onAppLocale(() => child?.postMessage({ t: "language", locale: appLocale() }));

  const ask = (
    msg: { t: "command"; cmd: unknown } | { t: "snapshot" } | { t: "close" } | { t: "models" } | { t: "pair"; relay: string; access: Access; use: "code" | "models"; guest?: unknown } | { t: "guest-usage" } | { t: "diagnose"; ask: unknown },
  ) =>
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
  // Not the preload's: a page asks its own server. The native app asks here (src/app-host/main.ts).
  handle("code:models", async () => ask({ t: "models" }));
  handle("agent:config", async (config) => {
    const a = (config.settings as { attention?: { sound?: unknown; notify?: unknown } } | undefined)?.attention;
    if (a) attention = { sound: a.sound !== false, notify: a.notify !== false };
    start().postMessage({ t: "config", config });
    return { ok: true, value: true };
  });
  // The window's This-device keys: read when it opens (with whether the keychain keeps them), written on every change.
  handle("agent:providers-get", async () => ({ ok: true, value: { ...keys, keychain: keychainAvailable() } }));
  handle("agent:providers", async (a) => {
    const next = deviceKeysFrom({ providers: a.value, search: a.search });
    if (next.providers === keys.providers && next.search === keys.search) return { ok: true, value: true };
    saveDeviceKeys(next);
    keys = next;
    child?.postMessage({ t: "providers", value: withGateway(keys.providers), search: keys.search });
    return { ok: true, value: true };
  });

  handle("phone:list", async () => {
    let relay = "";
    try {
      relay = readFileSync(relayFile(), "utf8").trim().slice(0, 300);
    } catch {
      // never paired: the service this app signs in to
    }
    const keychain = keychainAvailable();
    // Guests' requests today, from the host that counts them; none while it isn't running.
    const counted = child && phones.some((p) => p.guest) ? await ask({ t: "guest-usage" }) : null;
    const usage = counted?.ok && counted.value && typeof counted.value === "object" ? (counted.value as Record<string, number>) : {};
    const list = phones.map((p) => (p.guest ? { ...shown(p), usedToday: typeof usage[p.id] === "number" ? usage[p.id] : 0 } : shown(p)));
    return { ok: true, value: { phones: list, relay: relay || accountService(), keychain, listed, trust, account: signedInService() } };
  });
  handle("phone:pair", async (a) => {
    if (typeof a.relay !== "string" || a.relay.length > 300) return { ok: false, error: tw("errors.needRelay") };
    if (!keychainAvailable()) return { ok: false, error: t("host.pairingKeychain") };
    const use = a.use === "models" ? "models" : "code";
    if (use === "models" && !anywhere.on) return { ok: false, error: tw("errors.turnOn") };
    // An invite for another person (docs/product/local-anywhere.md#sharing-with-other-people): models only, with terms.
    const guest = a.guest === undefined ? undefined : cleanGuestTerms(a.guest);
    if (guest === null) return { ok: false, error: tw("errors.needName") };
    if (guest && use !== "models") return { ok: false, error: tw("errors.onlyModels") };
    const group = guest ? "guest" : use;
    const max = guest ? MAX_GUESTS : MAX_PHONES;
    if (phones.filter((p) => pairingGroup(p) === group).length >= max)
      return { ok: false, error: guest ? `You can share with up to ${MAX_GUESTS} people. Remove one first.` : `You can pair up to ${MAX_PHONES} devices. Remove one first.` };
    const access = ACCESS.find((x) => x === a.access) ?? "watch";
    const r = await ask({ t: "pair", relay: a.relay, access, use, ...(guest ? { guest } : {}) });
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
  // What a browser signed in to the account gets without asking (docs/product/remote.md#asking-once).
  handle("phone:set-trust", async (a) => {
    const next = ACCOUNT_TRUSTS.find((x) => x === a.trust);
    if (!next) return { ok: false, error: "Not a choice." };
    setTrust(next);
    return { ok: true, value: true };
  });
  // Settings → Models → On this computer → Local Anywhere.
  handle("anywhere:get", async () => ({ ok: true, value: anywhere }));
  handle("anywhere:set", async (a) => {
    const next = anywhereFrom(a, anywhere);
    saveAnywhere(next);
    const toggled = next.on !== anywhere.on;
    anywhere = next;
    if (toggled) {
      // Off drops the connected browsers at once; their pairings stay for when it is turned on again.
      child?.postMessage({ t: "phones", list: served() });
      publish();
    }
    report();
    return { ok: true, value: anywhere };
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
    // A guest's terms can be changed later (a higher limit, a later end); the host reconnects them with the new ones.
    const terms = p.guest && a.guest !== undefined ? cleanGuestTerms({ ...p.guest, ...(a.guest as object), label: name }) : p.guest ? { ...p.guest, label: name } : undefined;
    if (terms === null) return { ok: false, error: tw("errors.needName") };
    setPhones(phones.map((x) => (x === p ? { ...p, name, access: asked ?? p.access, ...(terms ? { guest: terms } : {}) } : x)));
    return { ok: true, value: true };
  });
  handle("phone:remove", async (a) => {
    setPhones(phones.filter((x) => x.id !== a.id));
    return { ok: true, value: true };
  });

  // Local Anywhere keeps the app going from launch, before anything runs.
  report();
  // Started now, so saved automations run from launch.
  void ask({ t: "snapshot" });

  // Help → Troubleshooting asks the host for its state, a profile or a report (docs/operations/troubleshooting.md).
  useDiagnostics((d) => ask({ t: "diagnose", ask: d }));

  return {
    stop: async () => {
      stopping = true;
      if (!child) return;
      // Its last saves first (host.ts holds them back 600 ms); one that doesn't answer never keeps the app from quitting.
      await Promise.race([ask({ t: "close" }), new Promise((r) => setTimeout(r, CLOSE_MS))]);
      child?.kill();
    },
  };
}
