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
import { plain, siteLabel } from "../code/browser-web-rules.js";
import { proxyFromResolved } from "../network.js";

/** What every page of the websites' profile has: the proxy it goes through, the folder that keeps it, its extensions. */
export interface Ground {
  host: string;
  port: number;
  user: string;
  password: string;
  profile: string;
  extensions: string[];
}
/** `Cookie` of the app's framework. */
export interface Cookie {
  site: string;
  below: boolean;
  name: string;
  value: string;
  path: string;
  secure: boolean;
  hidden: boolean;
  across: "always" | "links" | "never" | null;
  until: number | null;
}

export type WebOrder =
  | { do: "open"; kind: "local" | "web"; url: string; root: string; way: Ground | null }
  // The window number `window` that the page `of` opened. They know each other, as signing in with another site needs.
  | { do: "opened"; of: string; window: number; url: string; root: string }
  // Nothing to see: a page of the profile, to clear it or to put something into it.
  | { do: "keep"; way: Ground }
  | { do: "cookies"; n: number; cookies: Cookie[] }
  | { do: "clear"; n: number }
  | { do: "extensions"; all: string[] }
  // The answer to a permission or a download that waits.
  | ({ do: "allow"; n: number; yes: boolean } & Given)
  // Only for the engine: this site may show notifications, as the user said earlier; and one of its notifications is gone.
  | { do: "notifies"; site: string }
  | { do: "noticed"; n: number; clicked: boolean }
  | { do: "sign-in"; n: number; given: { name: string; password: string } | null }
  | { do: "save"; n: number; to: string }
  | { do: "drop"; n: number }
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
  | { do: "mute"; on: boolean }
  // Only where there are developer tools (engine-pages.ts).
  | { do: "inspect"; on: boolean }
  | { do: "tools"; n: number; method: string; params: object };

/** What goes with a yes that the browser engine has no way to by itself. */
interface Given {
  place?: { latitude: number; longitude: number } | null;
  text?: string;
}
interface Givers {
  place: () => Promise<Given["place"]>;
  copied: () => Promise<string>;
  /** Whether it was pressed, once it is gone. */
  notify: (title: string, body: string, silent: boolean) => Promise<boolean>;
}
let givers: Givers | null = null;
export const setGivers = (g: Givers): void => void (givers = g);
/** What the user let a website have. A system's web view finds it itself. What can't be had is left out, and the page hears so. */
async function given(what: string[]): Promise<Given> {
  if (!engine || !givers) return {};
  if (what.includes("location")) return { place: await givers.place().catch(() => null) };
  // Elsewhere Chromium reads it. On Linux it can't without a screen.
  if (what.includes("clipboard") && process.platform === "linux") return givers.copied().then((text) => ({ text }), () => ({}));
  return {};
}

/** Why a page can't be reached, with the code Chromium has for it (`loadProblem`). */
const CODES: Record<string, number> = { name: -105, refused: -102, late: -118, certificate: -200, offline: -106, missing: -6 };
const BLOCKED = -20;
/** How long a script or a picture may take. */
const ANSWER_MS = 20_000;
/** A picture of everything in the page's memory takes longer. */
const TOOLS_MS = 90_000;

let send: (order: { id: string } & WebOrder) => void = () => {
  throw new Error("The app shows no pages.");
};
/** The browser engine, when the pages are its own (engine-pages.ts): it has developer tools, and a site for each page's files. */
let engine: { site: (id: string) => string } | null = null;
/** Where the orders go. */
export const setWebOrders = (fn: typeof send, by: typeof engine = null): void => void ([send, engine] = [fn, by]);

const pages = new Map<string, { said: (e: Record<string, unknown>) => void }>();

/** The project's folder as the app serves it to a page (`Web::served`), and back. */
export const OWN = "app://page/";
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

const BLANK = "about:blank";

type Said = Record<string, unknown>;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Someone waiting for the page to be there. */
interface Wait {
  done: () => void;
  fail: (e: Error) => void;
}

/** What a page says of itself. The first of each is what Electron's had, whose shape `code/browser.ts` was written for. */
interface PageEvents {
  "audio-state-changed": [];
  "before-input-event": [{ preventDefault: () => void }, PageKey];
  "console-message": [{ level: string; message: string; sourceId: string; lineNumber: number }];
  destroyed: [];
  "did-fail-load": [object, code: number, words: string, url: string, isMainFrame: boolean];
  "did-navigate": [];
  "did-navigate-in-page": [];
  "did-start-loading": [];
  "did-start-navigation": [{ isMainFrame: boolean; isSameDocument: boolean }];
  "did-stop-loading": [];
  "found-in-page": [object, { matches: number; activeMatchOrdinal: number }];
  "input-event": [object, { type: string }];
  login: [{ preventDefault: () => void }, { url: string }, { isProxy: boolean }, answer: (name?: string, password?: string) => void];
  "page-moved": [];
  "page-title-updated": [object, title: string];
  "render-process-gone": [object, { reason: string }];
  "will-navigate": [{ preventDefault: () => void }, url: string];
}
/** A key pressed while the page has the keyboard. */
export interface PageKey {
  type: string;
  key: string;
  meta: boolean;
  control: boolean;
  alt: boolean;
}
/** What a page that wants to open a window gets. */
type Opened = { action: "deny" } | { action: "allow"; createWindow: (o: { webContents: WebContents }) => void };

export class WebContents extends EventEmitter<PageEvents> {
  readonly id = randomUUID();
  /** Only local pages in the app's own shape need it. */
  root = "/";
  /** One of its notifications was pressed. The app's window comes forward by itself. */
  onNotice: () => void = () => undefined;
  #session: Session;
  /** The page that is seen, also while it still loads. */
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
  #windows: (url: string) => Opened = () => ({ action: "deny" });
  #waits: Wait[] = [];
  #answers = new Map<number, { done: (v: Said) => void; fail: (e: Error) => void }>();
  #count = 0;
  #sheets = new Map<string, string>();
  #ended: NodeJS.Timeout | undefined;
  #downloads = new Map<number, DownloadItem>();
  #tools = new EventEmitter();
  #attached = false;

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
  };

  /** Its session is the one with this profile. */
  isOf = (s: Session): boolean => this.#session === s;
  /** Shows a window that `by` opened, which is there already. */
  adopt(by: WebContents, window: number, url: string): void {
    this.root = by.root;
    // Until its page comes it is blank, and its opener may write into it. It must not have the name of where it is going.
    this.#here = BLANK;
    this.#next = url;
    this.#opened = true;
    this.#tell({ do: "opened", of: by.id, window, url, root: this.root });
    this.#begin();
  }
  /** Says something to the page's view, for what waits in it. */
  tell(order: Extract<WebOrder, { do: "allow" | "notifies" | "noticed" | "sign-in" | "save" | "drop" | "extensions" }>): void {
    if (!this.#gone && this.#opened) this.#tell(order);
  }

  loadURL(url: string): Promise<void> {
    // The blank page a tab starts on, which a view has by itself. The engine's has to be there for its developer tools.
    if (url === BLANK) {
      if (engine && !this.#opened && this.#session.kind === "local") {
        this.#tell({ do: "open", kind: "local", url, root: this.root, way: null });
        this.#opened = true;
      }
      return Promise.resolve();
    }
    const kind = this.#session.kind;
    const way = this.#session.ground();
    // The engine's side starts none without one, and says so in the tab (`wayOf` in engine-pages.ts).
    if (kind === "web" && !way && !engine) return Promise.reject(new Error("Websites have no way out."));
    const to = toApp(url, this.root);
    const there = new Promise<void>((done, fail) => this.#waits.push({ done, fail }));
    this.#next = url;
    this.#tell(this.#opened ? { do: "go", url: to } : { do: "open", kind, url: to, root: this.root, way });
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
    // A download ends with its page.
    for (const d of [...this.#downloads.values()]) d.end("cancelled");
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
      case "arrived":
        // A page can keep "loaded" from ever coming, so its address counts from here on.
        this.#arrived(url);
        if (engine && this.#session.may("notifications", siteOf(url))) this.tell({ do: "notifies", site: siteOf(url) });
        return;
      case "loaded":
        this.#next = "";
        this.#end();
        return this.#settle();
      case "unreachable": {
        const why = text(e.why, 20);
        const code = this.#session.refused(url) ? BLOCKED : (CODES[why] ?? (number(e.code) || -2));
        this.#failed(code, code === BLOCKED ? "ERR_BLOCKED_BY_CLIENT" : text(e.words, 300) || why, url);
        return;
      }
      case "refused":
        if (this.#session.kind === "web" && /^mailto:/i.test(url)) return void this.#mail(url);
        // The app has stopped it already; browser.ts says so where the user sees it.
        this.emit("will-navigate", { preventDefault: () => undefined }, url);
        // Who sent it there hears of it. For a link that was pressed, the page stays as it is.
        return this.#here && this.#here !== BLANK && !this.#waits.length ? undefined : this.#failed(BLOCKED, "ERR_BLOCKED_BY_CLIENT", url);
      case "title":
        this.#title = text(e.title, 500);
        return void this.emit("page-title-updated", {}, this.#title);
      case "window": {
        if (e.pressed === true) this.emit("input-event", {}, { type: "mouseDown" });
        const answer = this.#windows(url);
        // One that is there already and isn't shown is closed by the app.
        if (answer.action !== "allow") return;
        const page = new WebContents(this.#session);
        page.root = this.root;
        answer.createWindow({ webContents: page });
        if (typeof e.window === "number") return page.adopt(this, e.window, url);
        return void page.loadURL(url).catch(() => undefined);
      }
      case "console":
        return void this.emit("console-message", { level: text(e.level, 10), message: text(e.text, 2000), sourceId: text(e.source, 1000), lineNumber: number(e.line) });
      case "found": {
        // -1: they are there, and this system doesn't count them.
        const matches = e.any !== true ? 0 : typeof e.matches === "number" ? e.matches : -1;
        const f = this.#found;
        // A system says how many there are, not which one it shows.
        if (typeof e.at === "number") f.at = e.at;
        else if (matches > 0) f.at = f.next ? ((f.at - 1 + (f.back ? -1 : 1) + matches) % matches) + 1 : 1;
        return void this.emit("found-in-page", {}, { matches, activeMatchOrdinal: f.at });
      }
      case "answer": {
        const a = this.#answers.get(number(e.n));
        return typeof e.error === "string" ? a?.fail(new Error(e.error.slice(0, 1000))) : a?.done(e);
      }
      case "closed":
        return this.close();
      case "asks": {
        const n = number(e.n);
        const no = () => this.tell({ do: "allow", n, yes: false });
        const what = strings(e.what);
        return void this.#session
          .asks(this, what, text(e.from, 2000))
          .then(async (yes) => this.tell({ do: "allow", n, yes, ...(yes ? await given(what) : {}) }))
          .catch(no);
      }
      case "notice": {
        const n = number(e.n);
        const from = text(e.from, 2000);
        const gone = (clicked: boolean) => this.tell({ do: "noticed", n, clicked });
        // Asked again for each one, as the user may have taken their yes back.
        if (!givers || from !== siteOf(this.getURL()) || !this.#session.may("notifications", from)) return gone(false);
        // The site's name leads, where no words of the page can push it away or stand for the app's own.
        const words = [text(e.title, 200), text(e.body, 1000)].map((w) => plain(w, 1000)).filter(Boolean);
        return void givers.notify(plain(siteLabel(from), 200), words.join("\n"), e.silent === true).then(
          (clicked) => {
            if (clicked) this.onNotice();
            gone(clicked);
          },
          () => gone(false),
        );
      }
      case "sign-in": {
        // As Electron does it: nobody who takes it on is a no, and so is an answer without both.
        const n = number(e.n);
        const answer = (name?: string, password?: string) => this.tell({ do: "sign-in", n, given: name === undefined || password === undefined ? null : { name, password } });
        let taken = false;
        this.emit("login", { preventDefault: () => (taken = true) }, { url: text(e.from, 2000) }, { isProxy: false }, answer);
        return void (taken || answer());
      }
      case "download": {
        const n = number(e.n);
        const item = new DownloadItem({ url, name: text(e.name, 500), size: number(e.size) }, (o) => this.tell({ ...o, n }));
        item.once("done", () => this.#downloads.delete(n));
        this.#downloads.set(n, item);
        return this.#session.downloads(item, this);
      }
      case "downloading":
        return this.#downloads.get(number(e.n))?.moved(number(e.got), number(e.of));
      case "downloaded":
        return this.#downloads.get(number(e.n))?.end(e.worked === true ? "completed" : "interrupted");
      case "tools":
        return void this.#tools.emit("message", {}, text(e.method, 200), e.params);
      case "gone":
        this.emit("render-process-gone", {}, { reason: "the page's process ended" });
        this.#end();
        // Whoever waits for a page to open waits for one that never comes.
        return this.#settle(new Error("The page's process ended."));
      case "unkept":
        return this.#session.unkept(text(e.words, 500));
      case "failed":
        return this.#failed(-2, text(e.words, 300), this.#next || this.#here);
      case "key":
        return void this.emit("before-input-event", { preventDefault: () => undefined }, { type: "keyDown", key: text(e.key, 20), meta: process.platform === "darwin", control: process.platform !== "darwin", alt: false });
    }
  }
  async #mail(url: string): Promise<void> {
    if (await this.#session.asks(this, ["mail"], this.getURL(), url).catch(() => false)) await openMail(url).catch(() => undefined);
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
  setWindowOpenHandler(fn: (url: string) => Opened): void {
    this.#windows = fn;
  }

  #ask(order: (n: number) => WebOrder, ms = ANSWER_MS): Promise<Said> {
    const n = ++this.#count;
    return new Promise<Said>((done, fail) => {
      const late = setTimeout(() => fail(new Error("The page didn't answer.")), ms);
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
    const files = engine ? engine.site(this.id) : process.platform === "win32" ? "http://app.page" : site;
    const there = site === siteOf(OWN) ? files : site;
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

  /** The page's developer tools. A system's web views have none (`limitBrowser`), and what the engine's may do is on a list there. */
  debugger = {
    attach: (): void => {
      if (!engine || this.#attached) throw new Error("No developer tools here.");
      this.#attached = true;
      this.#tell({ do: "inspect", on: true });
    },
    isAttached: (): boolean => this.#attached,
    detach: (): void => {
      if (this.#attached) this.#tell({ do: "inspect", on: false });
      this.#attached = false;
      this.#tools.removeAllListeners();
    },
    on: (what: "message", fn: (e: object, method: string, params: unknown) => void): void => void this.#tools.on(what, fn),
    removeListener: (what: "message", fn: (e: object, method: string, params: unknown) => void): void => void this.#tools.removeListener(what, fn),
    sendCommand: async (method: string, params: object = {}): Promise<unknown> => {
      if (!this.#attached) throw new Error("No developer tools here.");
      return (await this.#ask((n) => ({ do: "tools", n, method, params }), TOOLS_MS)).result;
    },
  };
}

/** A picture that is ready to send as it is. */
export class Shot {
  constructor(
    private jpeg: Buffer,
    private size: { width: number; height: number },
  ) {}
  getSize = () => this.size;
  toJPEG = (): Buffer => this.jpeg;
}

// ── What pages keep ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A download: it waits until `resume` says where it goes. The page's view has
 * it, so it ends when that is closed.
 */
export class DownloadItem extends EventEmitter<{ updated: [object, "progressing"]; done: [object, "completed" | "cancelled" | "interrupted"] }> {
  #file = "";
  #got = 0;
  #over = false;
  #begun = false;
  constructor(
    private of: { url: string; name: string; size: number },
    private tell: (o: { do: "save"; to: string } | { do: "drop" }) => void,
  ) {
    super();
  }
  getFilename = (): string => this.of.name;
  getURL = (): string => this.of.url;
  getTotalBytes = (): number => this.of.size;
  getReceivedBytes = (): number => this.#got;
  setSavePath = (file: string): void => void (this.#file = file);
  resume(): void {
    if (this.#over || this.#begun) return;
    this.#begun = true;
    this.tell({ do: "save", to: this.#file });
  }
  cancel(): void {
    if (this.#over) return;
    this.tell({ do: "drop" });
    this.end("cancelled");
  }
  moved(got: number, of: number): void {
    if (this.#over) return;
    this.#got = got;
    if (of) this.of.size = of;
    this.emit("updated", {}, "progressing");
  }
  end(how: "completed" | "cancelled" | "interrupted"): void {
    if (this.#over) return;
    this.#over = true;
    this.emit("done", {}, how);
  }
}

/** How long clearing the profile or putting something into it may take. */
const KEEP_MS = 60_000;

/** A page of the profile that nobody sees, for what is done to the profile and not to a website. */
class Keeper {
  readonly id = randomUUID();
  #count = 0;
  #waits = new Map<number, Wait & { refused: (which: unknown[]) => void }>();
  /** What became of each extension, by its folder. */
  readonly extensions: Promise<Said[]>;
  #loaded: (all: Said[]) => void = () => undefined;
  #failed: (e: Error) => void = () => undefined;

  constructor(way: Ground) {
    this.extensions = new Promise((done, fail) => ([this.#loaded, this.#failed] = [done, fail]));
    // Only who adds one waits for it.
    this.extensions.catch(() => undefined);
    pages.set(this.id, this);
    send({ id: this.id, do: "keep", way });
  }
  ask(order: { do: "clear" } | { do: "cookies"; cookies: Cookie[] }): Promise<void> {
    const n = ++this.#count;
    return new Promise<void>((resolve, reject) => {
      const late = setTimeout(() => this.#waits.get(n)?.fail(new Error("The browser didn't answer.")), KEEP_MS);
      const end = () => (clearTimeout(late), this.#waits.delete(n));
      this.#waits.set(n, {
        done: () => (end(), resolve()),
        fail: (e) => (end(), reject(e)),
        refused: (which) => (end(), which.length ? reject(new Error("Refused.")) : resolve()),
      });
      send({ id: this.id, n, ...order });
    });
  }
  said(e: Said): void {
    if (e.is === "answer") {
      const w = this.#waits.get(number(e.n));
      if (typeof e.error === "string") w?.fail(new Error(e.error.slice(0, 1000)));
      else if (Array.isArray(e.refused)) w?.refused(e.refused);
      else w?.done();
    } else if (e.is === "extensions") this.#loaded(Array.isArray(e.all) ? (e.all as Said[]) : []);
    // What can't be kept would be gone with this page, so nothing is put there.
    else if (e.is === "gone" || e.is === "failed" || e.is === "unkept" || e.is === "refused") this.#stop(new Error(text(e.words, 500) || "The browser can't be reached."));
  }
  #stop(e: Error): void {
    this.#failed(e);
    for (const w of [...this.#waits.values()]) w.fail(e);
  }
  close(): void {
    if (!pages.delete(this.id)) return;
    this.#stop(new Error("The page is closed."));
    send({ id: this.id, do: "close" });
  }
}

/** What a page may want, in Chromium's words (`permissionFor`). What isn't here is refused. */
const PERMISSIONS: Record<string, string> = { location: "geolocation", notifications: "notifications", clipboard: "clipboard-read", mail: "openExternal" };

/** What is asked, by whom, and for "media" which of the two. */
export interface PermissionDetails {
  isMainFrame: boolean;
  requestingUrl: string;
  mediaTypes?: readonly string[];
  externalURL?: string;
}
type Asker = (wc: WebContents, permission: string, answer: (yes: boolean) => void, details: PermissionDetails) => void;
type Checker = (permission: string, site: string) => boolean;
type Downloader = (e: { preventDefault: () => void }, item: DownloadItem, wc: WebContents) => void;
interface SetCookie {
  url: string;
  name: string;
  value: string;
  path?: string;
  domain?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
  expirationDate?: number;
}
const ACROSS: Record<string, Cookie["across"]> = { no_restriction: "always", lax: "links", strict: "never" };

export class Session {
  way: WebProxy | null = null;
  #ask: Asker | null = null;
  #check: Checker | null = null;
  #downloader: Downloader | null = null;
  #keeper: Keeper | null = null;
  #extensions: string[] = [];
  #told = false;
  constructor(readonly kind: "local" | "web") {}

  /** Websites' one way out, which goes on through the company's proxy where there is one. */
  setProxy = async (): Promise<void> => {
    if (this.kind === "web") this.way ??= await startWebProxy({ upstream: companyProxy });
  };
  refused = (url: string): boolean => URL.canParse(url) && this.way?.refused(new URL(url).hostname) === true;
  /** Null for the user's own pages, and as long as there is no way out. */
  ground(): Ground | null {
    const w = this.way;
    return w && { host: w.host, port: w.port, user: w.user, password: w.password, profile: folder(), extensions: this.#extensions };
  }

  // ── What a page wants ────────────────────────────────────────────────────────────────────────────────────────────

  setPermissionRequestHandler = (fn: Asker): void => void (this.#ask = fn);
  setPermissionCheckHandler = (fn: Checker | null): void => void (this.#check = fn);
  /** Whether the user said yes to it for this site earlier. */
  may = (permission: string, site: string): boolean => !!site && this.#check?.(permission, site) === true;
  on = (_what: "will-download", fn: Downloader): void => void (this.#downloader = fn);
  /** Everything it wants at once, or none of it. */
  async asks(wc: WebContents, what: string[], from: string, mail?: string): Promise<boolean> {
    const media = what.filter((w) => w === "camera" || w === "microphone");
    const rest = what.filter((w) => w !== "camera" && w !== "microphone");
    if (!this.#ask || !what.length || !rest.every((w) => Object.hasOwn(PERMISSIONS, w))) return false;
    const each = [...rest.map((w) => [PERMISSIONS[w], {}] as const), ...(media.length ? [["media", { mediaTypes: media.map((m) => (m === "camera" ? "video" : "audio")) }] as const] : [])];
    for (const [permission, more] of each) {
      // Who asks may be a page inside this one.
      const details = { requestingUrl: from, isMainFrame: siteOf(from) === siteOf(wc.getURL()), externalURL: mail, ...more };
      if (!(await new Promise<boolean>((done) => this.#ask!(wc, permission, done, details)))) return false;
    }
    return true;
  }
  /** What websites keep would be lost with each tab, which the user has to know. Said once, as every tab finds it. */
  unkept(why: string): void {
    if (this.#told) return;
    this.#told = true;
    unkept(why);
  }
  /** It is kept again, so the user hears of the next time. */
  kept(): void {
    this.#told = false;
  }
  downloads(item: DownloadItem, wc: WebContents): void {
    if (this.#downloader) this.#downloader({ preventDefault: () => item.cancel() }, item, wc);
    else item.cancel();
  }

  // ── What it keeps ────────────────────────────────────────────────────────────────────────────────────────────────

  #keep(): Keeper {
    const way = this.ground();
    if (!way) throw new Error("Websites have no way out.");
    return (this.#keeper ??= new Keeper(way));
  }
  #let(): void {
    this.#keeper?.close();
    this.#keeper = null;
  }

  cookies = {
    /** The page they go through stays until `flushStore`. */
    set: (c: SetCookie): Promise<void> =>
      this.#keep().ask({
        do: "cookies",
        cookies: [{ site: c.domain?.replace(/^\./, "") ?? new URL(c.url).hostname, below: !!c.domain, name: c.name, value: c.value, path: c.path ?? "/", secure: c.secure === true, hidden: c.httpOnly === true, across: ACROSS[c.sameSite ?? ""] ?? null, until: c.expirationDate === undefined ? null : Math.floor(c.expirationDate) }],
      }),
    flushStore: async (): Promise<void> => this.#let(),
  };

  /** Everything: cookies, storage, caches and workers. */
  async clearData(): Promise<void> {
    try {
      await this.#keep().ask({ do: "clear" });
    } finally {
      this.#let();
    }
  }
  /** Every page of the profile has the same ones. */
  #have(all: string[]): void {
    this.#extensions = all;
    const mine = [...pages.values()].filter((p) => p instanceof WebContents && p.isOf(this)) as WebContents[];
    for (const p of mine) p.tell({ do: "extensions", all });
    // The browser engine runs them without a page too.
    if (!mine.length) send({ id: "", do: "extensions", all });
  }
  /** Those of the last time. They come with the first page. */
  begin = (all: string[]): void => void (this.#extensions = all);
  extensions = {
    loadExtension: async (dir: string): Promise<{ id: string }> => {
      if (!takesExtensions()) throw new Error("The browser takes no extensions.");
      const before = this.#extensions;
      this.#let();
      this.#have([...before.filter((d) => d !== dir), dir]);
      let late: NodeJS.Timeout | undefined;
      try {
        const all = await Promise.race([this.#keep().extensions, new Promise<never>((_, no) => (late = setTimeout(() => no(new Error("The browser didn't answer.")), KEEP_MS)))]);
        const mine = all[this.#extensions.indexOf(dir)];
        if (typeof mine?.name !== "string") throw new Error(text(mine?.error, 500) || "It wasn't loaded.");
        return { id: dir };
      } catch (e) {
        this.#have(this.#extensions.filter((d) => d !== dir));
        throw e;
      } finally {
        clearTimeout(late);
        this.#let();
      }
    },
    removeExtension: (dir: string): void => this.#have(this.#extensions.filter((d) => d !== dir)),
  };
}

/**
 * Off, also where websites are on: on macOS the background of an extension reaches this computer and its network past the proxy
 * (docs/operations/security.md#websites-in-the-native-app).
 */
export const takesExtensions = (): boolean => process.env.NEURALGTR_NATIVE_EXTENSIONS === "on";

let folder: () => string = () => {
  throw new Error("Nowhere to keep websites' data.");
};
let unkept: (why: string) => void = () => undefined;
/** Tells the user that the profile can't be kept, and why. */
export const whenUnkept = (fn: typeof unkept): void => void (unkept = fn);
/** Where the websites' profile is kept. */
export const setProfileFolder = (fn: typeof folder): void => void (folder = fn);
let openMail: (url: string) => Promise<void> = async () => undefined;
/** Opens the user's mail program. */
export const setMailer = (fn: typeof openMail): void => void (openMail = fn);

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
  constructor(o: { webContents: WebContents } | { session: Session }) {
    this.webContents = "webContents" in o ? o.webContents : new WebContents(o.session);
  }
  setBounds: (at: object) => void = () => undefined;
}
export interface Views {
  addChildView: (view: WebContentsView) => void;
  removeChildView: (view: WebContentsView) => void;
}
export class BaseWindow {
  #gone = false;
  contentView: Views = { addChildView: () => undefined, removeChildView: () => undefined };
  isDestroyed = (): boolean => this.#gone;
  destroy = (): void => void (this.#gone = true);
}

/** What happened in a page (`app:web-said`). */
export function webSaid(a: Record<string, unknown>): void {
  pages.get(String(a.id))?.said(a);
}
