/**
 * Web pages in the native app (docs/product/desktop-core.md#the-built-in-browser). The built-in browser is the main
 * process's own (src/code/browser.ts, browser-profile.ts), and this stands where Electron's WebContentsView and Session
 * stood: the app has the system's web view, is told what to do with it (`app:web`) and says what happened
 * (`app:web-said`).
 *
 * - The app judges where a page goes by itself, as it can't wait for an answer (browser.rs, websites.rs), and websites
 *   have one way out, web-proxy.ts. Without it no website loads.
 * - `getURL` is the page that is there, never one that is still on its way. A script checks where it runs, inside a
 *   world the page can't touch, and gives nothing when that is another site.
 * - What a system's web view can't do is refused with a reason, never left out in silence.
 */

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadNetworkSettings } from "@/lib/network/corporate";

import { startWebProxy, type WebProxy } from "./web-proxy.js";
import { proxyFromResolved } from "../network.js";

export type WebOrder =
  | { do: "open"; kind: "local" | "web"; url: string; root: string; way: { host: string; port: number; user: string; password: string } | null }
  | { do: "go"; url: string }
  | { do: "back" | "forward" | "reload" | "stop" | "close" | "find-stop" | "select-all" }
  | { do: "run"; n: number; script: string }
  | { do: "picture"; n: number }
  // Only for a page of that site: it may have gone on to another one when this arrives.
  | { do: "press"; site: string; x: number; y: number; clicks: number }
  | { do: "type"; site: string; text: string }
  | { do: "enter"; site: string }
  | { do: "find"; words: string; back: boolean }
  | { do: "zoom"; to: number }
  | { do: "mute"; on: boolean };

/** Why a page can't be reached, with the code Chromium has for it (`loadProblem`). */
const CODES: Record<string, number> = { name: -105, refused: -102, late: -118, certificate: -200, offline: -106 };
const BLOCKED = -20;
/** How long a script or a picture may take. */
const ANSWER_MS = 20_000;

let send: (order: { id: string } & WebOrder) => void = () => {
  throw new Error("The app shows no pages.");
};
/** Where the orders go. */
export const setWebOrders = (fn: typeof send): void => void (send = fn);

const pages = new Map<string, WebContents>();

/** The project's folder as the app serves it to a page (`Web::served`), and back. */
const OWN = "app://page/";
const toApp = (url: string, root: string) => {
  if (!url.startsWith("file:")) return url;
  const u = new URL(url);
  const rel = path.relative(root, fileURLToPath(u)).split(path.sep).map(encodeURIComponent).join("/");
  return `${OWN}${rel}${u.search}${u.hash}`;
};
/** Only for a page of the user's own: elsewhere `app.page` is a name that anyone may have. */
const fromApp = (given: string, root: string) => {
  // Windows has no schemes of an app's own, so a page there has this address.
  const url = process.platform === "win32" ? given.replace(/^http:\/\/app\.page\//, OWN) : given;
  if (!url.startsWith(OWN) || !URL.canParse(url)) return url;
  const u = new URL(url);
  try {
    const file = path.join(root, decodeURIComponent(u.pathname.slice(1)));
    // One that leads out of the project, or that nobody can read, isn't a file of it.
    if (file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return `${pathToFileURL(file)}${u.search}${u.hash}`;
  } catch {
    // Not an address of a file.
  }
  return url;
};
const siteOf = (url: string) => (URL.canParse(url) ? `${new URL(url).protocol}//${new URL(url).host}` : "");

type Said = Record<string, unknown>;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Someone waiting for the page to be there. */
interface Wait {
  done: () => void;
  fail: (e: Error) => void;
}

export class WebContents extends EventEmitter {
  readonly id = randomUUID();
  /** Only local pages in the app's own shape need it. */
  root = "/";
  #session: Session;
  /** The page that is there. */
  #here = "";
  /** The one on its way. */
  #next = "";
  #title = "";
  #loading = false;
  #back = false;
  #forward = false;
  #zoom = 1;
  /** What was looked for last, and which of its places is shown. */
  #found = { words: "", at: 0, back: false, next: false };
  #muted = false;
  #opened = false;
  #gone = false;
  #windows: (o: { url: string; disposition: string }) => { action: string; createWindow?: (o: object) => WebContents } = () => ({ action: "deny" });
  #waits: Wait[] = [];
  #answers = new Map<number, { done: (v: Said) => void; fail: (e: Error) => void }>();
  #count = 0;
  #sheets = new Map<string, string>();
  #ended: NodeJS.Timeout | undefined;

  constructor(s: Session) {
    super();
    this.setMaxListeners(0);
    this.#session = s;
    pages.set(this.id, this);
  }

  #tell(order: WebOrder): void {
    if (this.#gone) throw new Error("The page is closed.");
    if (this.#opened || order.do === "open") send({ id: this.id, ...order });
  }

  // ── Where it is ──────────────────────────────────────────────────────────────────────────────────────────────────

  getURL = (): string => this.#here || this.#next;
  getTitle = (): string => this.#title;
  isLoading = (): boolean => this.#loading;
  isDestroyed = (): boolean => this.#gone;
  /** No system says so. */
  isCurrentlyAudible = (): boolean => false;
  isAudioMuted = (): boolean => this.#muted;
  getZoomFactor = (): number => this.#zoom;
  navigationHistory = {
    canGoBack: (): boolean => this.#back,
    canGoForward: (): boolean => this.#forward,
    goBack: (): void => this.#tell({ do: "back" }),
    goForward: (): void => this.#tell({ do: "forward" }),
    getEntryAtIndex: (): undefined => undefined,
    removeEntryAtIndex: (): boolean => false,
  };

  loadURL(url: string): Promise<void> {
    // The blank page a tab starts on, which a view has by itself.
    if (url === "about:blank") return Promise.resolve();
    const kind = this.#session.kind;
    const way = this.#session.way;
    if (kind === "web" && !way) return Promise.reject(new Error("Websites have no way out."));
    const to = toApp(url, this.root);
    const there = new Promise<void>((done, fail) => this.#waits.push({ done, fail }));
    this.#next = url;
    this.#tell(this.#opened ? { do: "go", url: to } : { do: "open", kind, url: to, root: this.root, way: way ? { host: way.host, port: way.port, user: way.user, password: way.password } : null });
    this.#opened = true;
    this.#begin();
    return there;
  }
  reload = (): void => this.#tell({ do: "reload" });
  stop = (): void => this.#tell({ do: "stop" });
  focus = (): void => undefined;
  close(): void {
    if (this.#gone) return;
    if (this.#opened) this.#tell({ do: "close" });
    this.#gone = true;
    pages.delete(this.id);
    const closed = new Error("The page is closed.");
    this.#settle(closed);
    for (const a of [...this.#answers.values()]) a.fail(closed);
    clearTimeout(this.#ended);
    this.emit("destroyed");
  }

  #settle(e?: Error): void {
    for (const w of this.#waits.splice(0)) if (e) w.fail(e); else w.done();
  }
  #begin(): void {
    clearTimeout(this.#ended);
    if (this.#loading) return;
    this.#loading = true;
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    this.emit("did-start-loading");
  }
  #end(): void {
    clearTimeout(this.#ended);
    if (!this.#loading) return;
    this.#loading = false;
    this.emit("did-stop-loading");
  }
  #arrived(url: string): void {
    this.#next = "";
    this.#here = url;
    this.emit("did-navigate");
  }

  /** An address as the app says it. */
  #address = (url: string): string => (this.#session.kind === "local" ? fromApp(url, this.root) : url);
  /** The site that is there, as the app knows it. */
  #site = (): string => siteOf(toApp(this.getURL(), this.root));

  // ── What the app says ────────────────────────────────────────────────────────────────────────────────────────────

  said(e: Said): void {
    const url = this.#address(text(e.url, 100_000));
    switch (e.is) {
      case "at": {
        [this.#back, this.#forward] = [e.back === true, e.forward === true];
        if (e.loading === true) {
          this.#next = url;
          this.#begin();
        } else if (this.#loading) {
          // Whether it is there or can't be reached comes next. One that was stopped says neither.
          clearTimeout(this.#ended);
          this.#ended = setTimeout(() => {
            this.#next = "";
            this.#end();
            this.#settle();
          }, 300);
        } else if (url && url !== this.#here) {
          this.#here = url;
          this.emit("did-navigate-in-page");
        }
        this.emit("page-moved");
        return;
      }
      case "loaded":
        this.#arrived(url || this.#next || this.#here);
        this.#end();
        return this.#settle();
      case "unreachable": {
        const why = text(e.why, 20);
        const code = this.#session.refused(url) ? BLOCKED : (CODES[why] ?? -2);
        this.#failed(code, code === BLOCKED ? "ERR_BLOCKED_BY_CLIENT" : text(e.words, 300) || why, url);
        return;
      }
      case "refused":
        // The app has stopped it already; browser.ts says so where the user sees it.
        this.emit("will-navigate", { preventDefault: () => undefined }, url);
        return this.#here ? undefined : this.#failed(BLOCKED, "ERR_BLOCKED_BY_CLIENT", url);
      case "title":
        this.#title = text(e.title, 500);
        return void this.emit("page-title-updated", {}, this.#title);
      case "window": {
        if (e.pressed === true) this.emit("input-event", {}, { type: "mouseDown" });
        const answer = this.#windows({ url, disposition: "foreground-tab" });
        if (answer.action !== "allow" || !answer.createWindow) return;
        const page = new WebContents(this.#session);
        page.root = this.root;
        answer.createWindow({ webContents: page });
        return void page.loadURL(url).catch(() => undefined);
      }
      case "console":
        return void this.emit("console-message", { level: text(e.level, 10), message: text(e.text, 2000), sourceId: "", lineNumber: 0 });
      case "found": {
        // -1: they are there, and this system doesn't count them.
        const matches = e.any !== true ? 0 : typeof e.matches === "number" ? e.matches : -1;
        const f = this.#found;
        // The system says how many there are, not which one it shows.
        if (matches > 0) f.at = f.next ? ((f.at - 1 + (f.back ? -1 : 1) + matches) % matches) + 1 : 1;
        return void this.emit("found-in-page", {}, { matches, activeMatchOrdinal: f.at });
      }
      case "answer": {
        const a = this.#answers.get(number(e.n));
        return typeof e.error === "string" ? a?.fail(new Error(e.error.slice(0, 1000))) : a?.done(e);
      }
      case "gone":
        this.emit("render-process-gone", {}, { reason: "the page's process ended" });
        return this.#end();
      case "failed":
        return this.#failed(-2, text(e.words, 300), this.#next || this.#here);
      case "key":
        return void this.emit("before-input-event", { preventDefault: () => undefined }, { type: "keyDown", key: text(e.key, 20), meta: process.platform === "darwin", control: process.platform !== "darwin", alt: false });
    }
  }
  #failed(code: number, words: string, url: string): void {
    this.#next = "";
    this.emit("did-fail-load", {}, code, words, url, true);
    this.#end();
    this.#settle(new Error(words));
  }

  // ── What is done with it ─────────────────────────────────────────────────────────────────────────────────────────

  setZoomFactor(to: number): void {
    this.#zoom = to;
    this.#tell({ do: "zoom", to });
  }
  setAudioMuted(on: boolean): void {
    this.#muted = on;
    this.#tell({ do: "mute", on });
    this.emit("audio-state-changed");
  }
  findInPage(words: string, o: { forward?: boolean } = {}): void {
    const back = o.forward === false;
    this.#found = { words, at: this.#found.at, back, next: this.#found.words === words };
    this.#tell({ do: "find", words, back });
  }
  stopFindInPage = (): void => this.#tell({ do: "find-stop" });
  setWindowOpenHandler(fn: (o: { url: string; disposition: string }) => { action: string }): void {
    this.#windows = fn;
  }
  /** Calls between pages are off in every page that has a proxy. */
  setWebRTCIPHandlingPolicy = (): void => undefined;

  #ask(order: (n: number) => WebOrder): Promise<Said> {
    const n = ++this.#count;
    return new Promise<Said>((done, fail) => {
      const late = setTimeout(() => fail(new Error("The page didn't answer.")), ANSWER_MS);
      this.#answers.set(n, { done, fail });
      const end = () => {
        clearTimeout(late);
        this.#answers.delete(n);
      };
      this.#answers.set(n, { done: (v) => (end(), done(v)), fail: (e) => (end(), fail(e)) });
      try {
        this.#tell(order(n));
      } catch (e) {
        this.#answers.get(n)?.fail(e as Error);
      }
    });
  }
  /** Runs `code`, an expression, in a world apart from the page's, only while the page is on the site `getURL` names. */
  async executeJavaScriptInIsolatedWorld(_world: number, [{ code }]: { code: string }[]): Promise<unknown> {
    const site = this.#site();
    const there = site === siteOf(OWN) && process.platform === "win32" ? "http://app.page" : site;
    const script = `if (location.protocol + "//" + location.host !== ${JSON.stringify(there)}) return JSON.stringify({ moved: location.href });\nconst out = await (${code});\nreturn JSON.stringify({ out });`;
    const { text: raw } = await this.#ask((n) => ({ do: "run", n, script }));
    const answer = JSON.parse(String(raw)) as { out?: unknown; moved?: string };
    if (answer.moved !== undefined) {
      // It is on another page already, though that one still loads: from here on this is where it is.
      this.#arrived(this.#address(answer.moved));
      throw new Error("The page went to another site meanwhile. Read it again (browser_read).");
    }
    return answer.out;
  }
  /** What the page shows, no larger than a model takes, as JPEG. */
  async capturePage(): Promise<Shot> {
    const here = () => this.executeJavaScriptInIsolatedWorld(0, [{ code: "1" }]);
    await here();
    const r = await this.#ask((n) => ({ do: "picture", n }));
    // Nor did it leave while the picture was taken.
    await here();
    return new Shot(Buffer.from(text(r.jpeg, 40_000_000), "base64"), { width: Math.round(number(r.width)), height: Math.round(number(r.height)) });
  }
  async insertCSS(css: string): Promise<string> {
    const key = `ngtr-${randomUUID()}`;
    this.#sheets.set(key, css);
    await this.executeJavaScriptInIsolatedWorld(0, [{ code: `(() => { const s = document.createElement("style"); s.id = ${JSON.stringify(key)}; s.textContent = ${JSON.stringify(css)}; document.documentElement.append(s); return [...document.querySelectorAll("[data-ngtr-secret]")].every((e) => getComputedStyle(e).webkitTextSecurity === "disc") ? 1 : 0; })()` }]).then((ok) => {
      // A page's own rules may win over it or forbid it. No picture then, rather than one with a password in it.
      if (!ok) throw new Error("What is secret on this page can't be covered, so there is no picture of it.");
    });
    return key;
  }
  async removeInsertedCSS(key: string): Promise<void> {
    if (this.#sheets.delete(key)) await this.executeJavaScriptInIsolatedWorld(0, [{ code: `(document.getElementById(${JSON.stringify(key)})?.remove(), 1)` }]);
  }
  sendInputEvent(e: { type: string; x?: number; y?: number; clickCount?: number; keyCode?: string }): void {
    if (e.type === "mouseDown" || e.type === "keyDown") this.emit("input-event", {}, { type: e.type });
    if (e.type === "mouseUp") this.#tell({ do: "press", site: this.#site(), x: number(e.x), y: number(e.y), clicks: e.clickCount ?? 1 });
    if (e.type === "keyDown" && e.keyCode === "Enter") this.#tell({ do: "enter", site: this.#site() });
  }
  selectAll = (): void => this.#tell({ do: "select-all" });
  insertText = async (words: string): Promise<void> => this.#tell({ do: "type", site: this.#site(), text: words });

  /** The system's web views have no developer tools to ask (`limitBrowser`). */
  debugger = {
    attach: (): void => {
      throw new Error("No developer tools here.");
    },
    isAttached: (): boolean => false,
    detach: (): void => undefined,
    on: (): void => undefined,
    removeListener: (): void => undefined,
    sendCommand: (): Promise<never> => Promise.reject(new Error("No developer tools here.")),
  };
}

/** A picture that is ready to send as it is. */
class Shot {
  constructor(
    private jpeg: Buffer,
    private size: { width: number; height: number },
  ) {}
  getSize = () => this.size;
  resize = (): Shot => this;
  toJPEG = (): Buffer => this.jpeg;
}

// ── What pages keep ────────────────────────────────────────────────────────────────────────────────────────────────

const cant = (what: string) => async (): Promise<never> => {
  throw new Error(`${what} isn't in this version of the app yet.`);
};

export class Session {
  way: WebProxy | null = null;
  constructor(readonly kind: "local" | "web") {}

  /** Websites' one way out, which goes on through the company's proxy where there is one. */
  setProxy = async (): Promise<void> => {
    if (this.kind === "web") this.way ??= await startWebProxy({ upstream: companyProxy });
  };
  refused = (url: string): boolean => URL.canParse(url) && this.way?.refused(new URL(url).hostname) === true;

  // The app refuses every permission and download, and the proxy judges each request.
  setPermissionRequestHandler = (): void => undefined;
  setPermissionCheckHandler = (): void => undefined;
  setDevicePermissionHandler = (): void => undefined;
  setDisplayMediaRequestHandler = (): void => undefined;
  on = (): void => undefined;
  webRequest = { onBeforeRequest: (): void => undefined };
  extensions = { loadExtension: cant("Adding an extension"), removeExtension: cant("Removing an extension") };
  cookies = { flushStore: async (): Promise<void> => undefined, set: cant("Importing sign-ins") };
  closeAllConnections = cant("Clearing the browser");
}

let resolve: (url: string) => Promise<string> = async () => "DIRECT";
/** Asks the system which proxy an address goes through. */
export const setProxyFinder = (fn: typeof resolve): void => void (resolve = fn);

/** The proxy a host goes through (docs/operations/corporate-networks.md), or null to go straight there. */
export async function companyProxy(host: string): Promise<URL | null> {
  const s = loadNetworkSettings(process.env);
  if (s.proxy === "none" || s.noProxy.some((n) => covers(n, host))) return null;
  if (s.proxy !== "system") return new URL(s.proxy);
  const found = proxyFromResolved(await resolve(`https://${host}/`));
  return found ? new URL(found) : null;
}
const covers = (rule: string, host: string) => {
  const name = rule.trim().toLowerCase().replace(/^\*?\./, "");
  return rule.trim() === "*" || (!!name && (host.toLowerCase() === name || host.toLowerCase().endsWith(`.${name}`)));
};

const sessions = new Map<string, Session>();
/** `persist:browser` is the websites'; anything else keeps nothing. */
export function fromPartition(name: string): Session {
  const s = sessions.get(name) ?? new Session(name === "persist:browser" ? "web" : "local");
  sessions.set(name, s);
  return s;
}

/** The app says where pages are shown, and there is nothing here to put them in. */
export class WebContentsView {
  readonly webContents: WebContents;
  constructor(o: { webContents?: WebContents; webPreferences?: { session?: unknown } }) {
    this.webContents = o.webContents ?? new WebContents(o.webPreferences?.session as Session);
  }
  setBounds = (): void => undefined;
}
export class BaseWindow {
  #gone = false;
  contentView = { addChildView: (): void => undefined, removeChildView: (): void => undefined };
  isDestroyed = (): boolean => this.#gone;
  destroy = (): void => void (this.#gone = true);
}

/** What happened in a page (`app:web-said`). */
export function webSaid(a: Record<string, unknown>): void {
  pages.get(String(a.id))?.said(a);
}
