/**
 * Stands where Electron stood, in the native app's host (docs/product/desktop-core.md#the-app-host): scripts/build-main.mjs
 * bundles the main process's own modules with this file as `electron`, so both apps run one implementation. What only
 * the program with the windows can do is asked of it (native.ts); the rest is Node's. It has the parts those modules
 * use and no more: a new one is added here when the bundle or its tests miss it.
 *
 * A question without an answer is a no: the cancel button, no folder, no keychain.
 */

import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { MessageBoxOptions, MessageBoxReturnValue, OpenDialogOptions, OpenDialogReturnValue, SaveDialogOptions, SaveDialogReturnValue } from "electron";

// eslint-disable-next-line no-restricted-syntax -- macOS only, and in a process without a window
import { fork, spawnSync, type ChildProcess } from "../start.js";
import { APP_ORIGIN } from "../policy.js";

import { ask, tell, type FileFilter, type Questions } from "./native.js";
import type { Options } from "./options.js";
import { BaseWindow, fromPartition, setGivers, setMailer, setProfileFolder, setProxyFinder, WebContentsView } from "./web-view.js";

// Bundled, so this is dist/.
const here = path.dirname(fileURLToPath(import.meta.url));

// ── The app ───────────────────────────────────────────────────────────────────────────────────────────────────────

let options: Options | null = null;
const started = (): Options => {
  if (!options) throw new Error("The host has no options yet.");
  return options;
};

/** What the app said when it started the host. Before anything else runs. */
export function configure(o: Options): void {
  options = o;
  mkdirSync(o.data, { recursive: true, mode: 0o700 });
  mkdirSync(o.logs, { recursive: true, mode: 0o700 });
  if (o.resources) Object.defineProperty(process, "resourcesPath", { value: o.resources, configurable: true });
}

let restart = false;

class App extends EventEmitter {
  /** false: run from this repository, with what the build scripts put into build/. */
  get isPackaged(): boolean {
    return started().resources !== null;
  }
  getVersion = (): string => started().version;
  getPreferredSystemLanguages = (): string[] => started().languages;
  getPath(name: string): string {
    const o = started();
    const paths: Record<string, string> = { userData: o.data, logs: o.logs, downloads: o.downloads, home: os.homedir(), temp: os.tmpdir() };
    const found = paths[name];
    if (!found) throw new Error(`No path is known for ${name}.`);
    return found;
  }
  focus = (): void => tell("window.show", { session: null });
  relaunch(): void {
    restart = true;
  }
  /** The app decides, and ends this process by closing its stdin. */
  quit = (): void => tell("app.quit", { restart });
}
export const app = new App();

// ── The window ────────────────────────────────────────────────────────────────────────────────────────────────────

let deliver: (channel: string, data: unknown) => void = () => undefined;
/** Where what the main process tells its windows goes. */
export function onWindowMessage(fn: (channel: string, data: unknown) => void): void {
  deliver = fn;
}

class WebContents extends EventEmitter {
  readonly id = 1;
  getURL = (): string => `${APP_ORIGIN}/app`;
  getZoomFactor = (): number => 1;
  focus = (): void => undefined;
  isDestroyed = (): boolean => false;
  send = (channel: string, data?: unknown): void => deliver(channel, data);
}

/** All of the app's windows as one: the app shows what it is told in the right one. */
export class BrowserWindow {
  static focused = false;
  static getAllWindows = (): BrowserWindow[] => [theWindow];
  static getFocusedWindow = (): BrowserWindow | null => (BrowserWindow.focused ? theWindow : null);
  static fromWebContents = (): BrowserWindow => theWindow;

  readonly webContents = new WebContents();
  isDestroyed = (): boolean => false;
  isFocused = (): boolean => BrowserWindow.focused;
  /** Showing it does whatever it takes to be seen. */
  isMinimized = (): boolean => false;
  restore = (): void => undefined;
  show = (): void => tell("window.show", { session: null });
  focus = (): void => undefined;
  // A page is put where the app draws the panel, so its place in the window means nothing here.
  isVisible = (): boolean => true;
  once = (): void => undefined;
  getContentBounds = (): { width: number; height: number } => ({ width: 100_000, height: 100_000 });
  contentView = { addChildView: (): void => undefined, removeChildView: (): void => undefined };
}
const theWindow = new BrowserWindow();

type Sender = { senderFrame: { url: string }; sender: WebContents };
type Handler = (e: Sender, arg: unknown) => unknown;
const handlers = new Map<string, Handler>();

export const ipcMain = {
  handle: (channel: string, fn: Handler): void => void handlers.set(channel, fn),
  /** A page's synchronous reads as it loads; the app has no page. */
  on: (): void => undefined,
};

export const answers = (channel: string): boolean => handlers.has(channel);

/** The app calls what its window may call (main.ts checks which). */
export async function invoke(channel: string, arg: unknown): Promise<unknown> {
  const fn = handlers.get(channel);
  if (!fn) throw new Error("This app can't do that.");
  const r = (await fn({ senderFrame: { url: theWindow.webContents.getURL() }, sender: theWindow.webContents }, arg)) as { ok?: unknown; value?: unknown; error?: unknown } | undefined;
  if (r?.ok === false) throw new Error(String(r.error));
  return r?.value;
}

// ── Dialogs ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Electron's dialogs take the window they belong to first, or no window. */
const last = <T>(args: unknown[]): T => args[args.length - 1] as T;
const filters = (o: { filters?: { name: string; extensions: string[] }[] }): FileFilter[] => (o.filters ?? []).map((f) => ({ name: f.name, extensions: [...f.extensions] }));

export const dialog = {
  async showMessageBox(...args: [unknown, MessageBoxOptions] | [MessageBoxOptions]): Promise<MessageBoxReturnValue> {
    const o = last<MessageBoxOptions>(args);
    const buttons = o.buttons?.length ? o.buttons : ["OK"];
    const no = { response: o.cancelId ?? -1, checkboxChecked: false };
    const r = await ask("dialog.message", {
      type: (o.type as "none" | undefined) ?? "none",
      title: o.title ?? "",
      message: o.message,
      detail: o.detail ?? "",
      buttons,
      default: o.defaultId ?? 0,
      cancel: o.cancelId ?? null,
      checkbox: o.checkboxLabel ? { label: o.checkboxLabel, checked: o.checkboxChecked === true } : null,
    }).catch((e: unknown) => {
      console.warn(`A question had no answer: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    });
    if (!r || r.button === null || !Number.isInteger(r.button) || r.button < 0 || r.button >= buttons.length) return no;
    return { response: r.button, checkboxChecked: !!o.checkboxLabel && r.checked };
  },
  async showOpenDialog(...args: [unknown, OpenDialogOptions] | [OpenDialogOptions]): Promise<OpenDialogReturnValue> {
    const o = last<OpenDialogOptions>(args);
    const many = o.properties?.includes("multiSelections") ?? false;
    const { paths } = await ask("dialog.open", {
      title: o.title ?? "",
      message: o.message ?? "",
      button: o.buttonLabel ?? "",
      folder: o.defaultPath ?? "",
      filters: filters(o),
      folders: o.properties?.includes("openDirectory") ?? false,
      many,
    });
    const filePaths = paths.filter((p) => path.isAbsolute(p)).slice(0, many ? undefined : 1);
    return { canceled: !filePaths.length, filePaths };
  },
  async showSaveDialog(...args: [unknown, SaveDialogOptions] | [SaveDialogOptions]): Promise<SaveDialogReturnValue> {
    const o = last<SaveDialogOptions>(args);
    const { path: file } = await ask("dialog.save", { title: o.title ?? "", path: o.defaultPath ?? "", filters: filters(o) });
    return file && path.isAbsolute(file) ? { canceled: false, filePath: file } : { canceled: true, filePath: "" };
  },
  /** Electron has no such dialog (`askSignIn` in browser-dialogs.ts). */
  async showSignInBox(o: Questions["dialog.sign-in"]): Promise<{ name: string; password: string } | null> {
    return (await ask("dialog.sign-in", o)).given;
  },
  showErrorBox: (title: string, content: string): void =>
    tell("dialog.message", { type: "error", title: "", message: title, detail: content, buttons: ["OK"], default: 0, cancel: 0, checkbox: null }),
};

// ── The system ────────────────────────────────────────────────────────────────────────────────────────────────────

export const shell = {
  openExternal: async (url: string): Promise<void> => void (await ask("open.url", { url })),
  /** Electron's way: the error's text, or "". */
  openPath: (file: string): Promise<string> =>
    ask("open.path", { path: file }).then(
      () => "",
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    ),
  showItemInFolder: (file: string): void => tell("open.reveal", { path: file }),
  beep: (): void => tell("beep", {}),
};

export const clipboard = {
  readText: async (): Promise<string> => (await ask("clipboard.read", {})).text,
  writeText: async (text: string): Promise<void> => void (await ask("clipboard.write", { text })),
};

export class Notification extends EventEmitter {
  static isSupported = (): boolean => true;
  constructor(private readonly o: { title: string; body: string; silent?: boolean }) {
    super();
  }
  show(): void {
    ask("notify", { title: this.o.title, body: this.o.body, silent: this.o.silent === true }).then(
      (r) => r.clicked && this.emit("click"),
      (e: unknown) => console.warn(`A notification wasn't shown: ${e instanceof Error ? e.message : String(e)}`),
    );
  }
}

let lastBlocker = 0;
export const systemPreferences = {
  /** macOS asks by itself when a page is let use it. */
  askForMediaAccess: async (): Promise<boolean> => true,
};

export const powerSaveBlocker = {
  start(type: "prevent-app-suspension" | "prevent-display-sleep"): number {
    const id = ++lastBlocker;
    tell("awake.start", { id, what: type === "prevent-display-sleep" ? "screen" : "system" });
    return id;
  },
  stop: (id: number): void => tell("awake.stop", { id }),
};

export const safeStorage = {
  isAsyncEncryptionAvailable: async (): Promise<boolean> => (await ask("keychain.available", {})).available,
  encryptStringAsync: async (text: string): Promise<Buffer> => Buffer.from((await ask("keychain.seal", { text })).sealed, "base64"),
  decryptStringAsync: async (data: Buffer): Promise<{ result: string }> => ({ result: (await ask("keychain.open", { sealed: data.toString("base64") })).text }),
};

/** Node's requests: the network settings are applied to them (network-electron.ts). */
export const net = { fetch: (url: string, init?: RequestInit): Promise<Response> => fetch(url, init) };

export const session = {
  defaultSession: {
    /** There is no Chromium whose requests would need one. */
    setProxy: async (): Promise<void> => undefined,
    resolveProxy: async (url: string): Promise<string> =>
      ask("proxy.resolve", { url }).then(
        (r) => r.proxy,
        () => "DIRECT",
      ),
  },
  /** The built-in browser's (web-view.ts). */
  fromPartition,
};
setProxyFinder(session.defaultSession.resolveProxy);
setProfileFolder(() => path.join(app.getPath("userData"), "browser-profile"));
setMailer((url) => shell.openExternal(url));
setGivers({
  place: async () => (await ask("place.find", {})).place,
  copied: clipboard.readText,
  notify: async (title, body, silent) => (await ask("notify", { title, body, silent })).clicked,
});
export { BaseWindow, WebContentsView };

/** Updates are the native app's own (docs/project/roadmap.md); src/updates.ts is only asked whether they are on. */
export const autoUpdater = new EventEmitter();

// ── Processes ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Electron's utility process as a Node process of its own (child.ts gives it `process.parentPort`). */
export class UtilityProcess extends EventEmitter {
  constructor(private readonly child: ChildProcess) {
    super();
    child.on("message", (m) => this.emit("message", m));
    child.on("error", (e) => console.error(e));
    child.on("exit", (code) => this.emit("exit", code ?? 1));
  }
  get stdout() {
    return this.child.stdout;
  }
  get stderr() {
    return this.child.stderr;
  }
  postMessage(m: unknown): void {
    // A message to one that just ended is lost; its `exit` says so.
    if (this.child.connected) this.child.send(m as object, () => undefined);
  }
  kill = (): boolean => this.child.kill();
}

/** The file it was started from may have been changed since this process was: the running program is asked (as ngtr-host does). */
function isTeamsNode(pid: number | undefined, team: string): boolean {
  const wanted = `-R=identifier "node" and anchor apple generic and certificate leaf[subject.OU] = "${team}"`;
  return pid !== undefined && spawnSync("/usr/bin/codesign", ["--verify", wanted, String(pid)], { env: {} }).status === 0;
}

export const utilityProcess = {
  fork(script: string, args: string[], o: { env?: Record<string, string | undefined>; cwd?: string }): UtilityProcess {
    // Windows programs don't start without it.
    const system = process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot };
    const child = fork(script, args, {
      cwd: o.cwd,
      env: { ...system, ...o.env },
      // This process's own options come first: in a packaged Mac app they check every file that is loaded, also the one here.
      execArgv: [...process.execArgv, "--import", pathToFileURL(path.join(here, "app-host-child.cjs")).href],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      // Copies values the way Electron does, `undefined` and bytes included.
      serialization: "advanced",
      windowsHide: true,
    } as Parameters<typeof fork>[2]);
    const team = started().nodeTeam;
    if (team && !isTeamsNode(child.pid, team)) {
      child.kill("SIGKILL");
      throw new Error("Its Node isn't the app's own. Install the app again.");
    }
    return new UtilityProcess(child);
  },
};
