/**
 * The built-in browser's pages in the browser engine (app/browser, docs/product/desktop-core.md#the-browser-engine) instead of a
 * system's web view. `web-view.ts` stays the browser's side of a page: its orders come here and become the engine's, and what the
 * engine says becomes what a web view would have said.
 *
 * - The app's window starts the engine and shows its pages, so everything goes through it: what is for the engine is a notice
 *   (`app:engine`), and what the engine says comes back as a call (`app:engine-said`).
 * - There is one engine for the user's own pages and one for websites, each with a proxy of its own as its only way out.
 * - The app's own pages (diagrams, previews, Python, servers' apps) may have a third, `own`. The window opens and closes them by
 *   itself (`app/crates/ngtr-app/src/own_pages.rs`); it only gets the way out for it here, which is one for strangers.
 * - A project's files have a site of their own, made up for each page and given out by the proxy.
 * - Scripts of the app run in a world apart from the page's (`WORLD`). What the developer tools may do is the engine's to judge
 *   (`rules.rs`), whatever is asked of it here.
 */

import { randomBytes } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { extensionSum } from "../code/browser-extensions.js";
import { heldDownloads } from "../code/browser-store.js";
import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { pageFile, readPageFile } from "./page-files.js";
import { app } from "./electron.js";
import { startWebProxy, type WebProxy } from "./web-proxy.js";
import { companyProxy, fromPartition, OWN, webSaid, type Cookie, type Ground, type WebOrder } from "./web-view.js";

const t = translator("desktop.browser", appLocale);

export type Kind = "local" | "web";
type Said = Record<string, unknown>;

/** What the window gets: an engine to start, something to tell it, or which of its pages a tab's is. */
export type EngineNotice =
  | { kind: Kind | "own"; start: { pages: Kind | "own"; proxy: { address: string; user: string; password: string }; languages: string[]; downloads?: string; extensions?: { folder: string; sum: string }[] }; /** Comes back with all that this engine says. */ run?: number }
  | { kind: Kind; tell: Record<string, unknown> }
  | { kind: Kind; page: number; view: string }
  /** Ends the engine and forgets what its pages kept. The number comes back. */
  | { kind: Kind; clear: number }
  /** An extension was removed: what it had stored goes with it. */
  | { kind: Kind; forget: string };

const WORLD = "neuralgtr";
/** The developer tools whose answers may hold the address of a project's page. */
const NAMES_IT = /^(Network|Accessibility|DOM)\.|^Runtime\.evaluate$/;
/** The size of a page that nobody sees (`HIDDEN` in code/browser.ts). The window gives it another while it shows it. */
const UNSEEN = { width: 1280, height: 860, scale: 1 };
/** The longest side of a picture, as `browser_screenshot` gives it to a model. */
const SIDE = 1568;
/** Chromium's number for a page that was left, stopped, or became a download. */
const ABORTED = -3;
const WORDS = { near: "ERR_BLOCKED_BY_CLIENT", name: "ERR_NAME_NOT_RESOLVED", refused: "ERR_CONNECTION_REFUSED", late: "ERR_CONNECTION_TIMED_OUT", missing: "ERR_FILE_NOT_FOUND" };

const ACROSS = { always: "None", links: "Lax", never: "Strict" };
/** A cookie as the engine takes it (`Cookie` in app/browser/src/orders.rs). */
const engineCookie = (c: Cookie) => ({ name: c.name, value: c.value, domain: `${c.below ? "." : ""}${c.site}`, path: c.path, secure: c.secure, httpOnly: c.hidden, ...(c.across ? { sameSite: ACROSS[c.across] } : {}), ...(c.until === null ? {} : { expires: c.until }) });

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const siteOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : "");
const blank = (url: string) => !url || url === "about:blank";

/**
 * Where the sites of projects' files are. It isn't under `localhost`, whose names many dev servers trust with what they have. The
 * engine knows it too (`rules.rs`), and lets its pages use what browsers keep for safe addresses, as they do for files.
 */
const FILES = ".project.invalid";

/** An engine's life: nothing of it, asked for and not there yet, or there. */
export type Life = { is: "off" } | { is: "starting"; held: readonly object[] } | { is: "on" };
export type Step = { type: "tell"; order: object } | { type: "begin" } | { type: "ready" } | { type: "ended" };
/** What becomes of it, whether it is to be started, and what it is told now. What comes too early waits. */
export function transition(life: Life, step: Step): { life: Life; start?: true; tell: readonly object[] } {
  if (step.type === "ended") return { life: { is: "off" }, tell: [] };
  if (step.type === "ready") return life.is === "starting" ? { life: { is: "on" }, tell: life.held } : { life, tell: [] };
  const orders = step.type === "tell" ? [step.order] : [];
  if (life.is === "on") return { life, tell: orders };
  return { life: { is: "starting", held: [...(life.is === "starting" ? life.held : []), ...orders] }, ...(life.is === "off" ? { start: true as const } : {}), tell: [] };
}

interface Page {
  id: string;
  kind: Kind;
  root: string;
  /** Its number in the engine, and what waits for it. */
  number?: number;
  held: (() => void)[];
  closed: boolean;
  /** The agent uses it, so its developer tools are on. */
  inspected?: boolean;
  /** The project's file it was opened with, and the site that has the files for it. */
  files?: { host: string; first: string };
  /** Where it was sent and hasn't come to yet. */
  going?: string;
  /** It has been sent somewhere at all: the blank page before that is nobody's news. */
  begun: boolean;
  /** The app opened it, and nothing but the engine's own blank page has been there. */
  fresh: boolean;
  /** Where it is, as the engine says it. */
  url: string;
  /** The page that is there is Chromium's own, which says that there is none. */
  failed: boolean;
  /** Where that was. It is still being drawn when the next address is on its way. */
  lost: string;
  /** Another page is there since it was last said to have loaded. */
  came: boolean;
  /** Its first page is there, and what can be gone back to from it is the blank one. Undefined before, false once it goes on. */
  alone?: boolean;
  loading: boolean;
  back: boolean;
  forward: boolean;
  /** Its downloads that aren't over, by the engine's numbers. */
  loads: Set<number>;
}

export function openEngine(notice: (o: EngineNotice) => void) {
  const pages = new Map<string, Page>();
  const byNumber = { local: new Map<number, Page>(), web: new Map<number, Page>() };
  const asks = new Map<number, Page>();
  const sites = new Map<string, Page>();
  const calls = new Map<number, { page: Page; done: (v: Said) => void; fail: (e: Error) => void }>();
  const lives: Record<Kind, Life> = { local: { is: "off" }, web: { is: "off" } };
  let count = 0;
  let own: Promise<WebProxy> | undefined;
  let ownNow: WebProxy | undefined;
  let strangers: Promise<WebProxy> | undefined;
  /** Who waits for cookies that were brought from another browser, and for all of them to be forgotten: the order that asked. */
  const brought = new Map<number, { id: string; n: number }>();
  const clears = new Map<number, { id: string; n: number }>();
  /** The start that an engine is of: what one from before still says doesn't count. */
  const runs: Record<Kind, number> = { local: 0, web: 0 };
  /** The folders of the extensions that the websites' engine has, why it didn't load some, and who waits to hear of them. */
  let extensions: string[] = [];
  const unloaded = new Map<string, { words: string; why: "changed" | "other" }>();
  const curious = new Set<string>();
  /** Why nothing of websites is kept now. Empty when it is. */
  let unkept = "";

  // ── The engines ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** A file of the project for the page whose site this is. */
  const files = (host: string, at: string) => {
    if (!host.endsWith(FILES)) return undefined;
    const page = sites.get(host);
    // One that is gone is nobody else's to answer for.
    if (!page?.files) return Promise.resolve(null);
    const name = pathOf(at);
    return name === null ? Promise.resolve(null) : readPageFile(page.root, page.files.first, name);
  };
  /** The app's own pages are strangers' too: nothing on this computer or its network for them, and no file of a project. */
  const startOwn = () =>
    void (strangers ??= startWebProxy({ upstream: companyProxy })).then(
      (w) => notice({ kind: "own", start: { pages: "own", proxy: { address: `${w.host}:${w.port}`, user: w.user, password: w.password }, languages: app.getPreferredSystemLanguages() } }),
      // Nothing starts without one, and the window waits no longer than it does for any start. The next one tries again.
      () => (strangers = undefined),
    );
  const wayOf = (kind: Kind): Promise<Ground | WebProxy> => {
    if (kind === "local") return (own ??= startWebProxy({ own: files, upstream: companyProxy }).then((p) => (ownNow = p)));
    const way = fromPartition("persist:browser").ground();
    return way ? Promise.resolve(way) : Promise.reject(new Error(t("websitesClosed")));
  };
  const step = (kind: Kind, s: Step) => {
    const next = transition(lives[kind], s);
    lives[kind] = next.life;
    if (next.start && kind === "web") unkept = "";
    if (next.start) {
      const run = (runs[kind] = ++count);
      wayOf(kind).then(
        (w) => run === runs[kind] && notice({ kind, run, start: { pages: kind, proxy: { address: `${w.host}:${w.port}`, user: w.user, password: w.password }, languages: app.getPreferredSystemLanguages(), ...(kind === "web" ? { downloads: heldDownloads(), extensions: extensions.map((folder) => ({ folder, sum: extensionSum(folder) })) } : {}) } }),
        (e: Error) => run === runs[kind] && ended(kind, e.message),
      );
    }
    for (const order of next.tell) notice({ kind, tell: order as Record<string, unknown> });
  };
  const tell = (kind: Kind, order: Record<string, unknown>) => step(kind, { type: "tell", order });

  /** The engine is gone, and its pages with it. The next address a tab goes to starts another. `quiet`: its pages come back. */
  function ended(kind: Kind, words?: string, quiet = false) {
    step(kind, { type: "ended" });
    // Nor does one that was on its way start any more.
    runs[kind] = ++count;
    for (const p of [...pages.values()].filter((p) => p.kind === kind)) {
      forget(p, "The page's process ended.");
      Object.assign(p, { number: undefined, held: [], going: undefined, begun: false, loading: false, failed: false, came: false, alone: undefined });
      for (const n of p.loads) say(p, "downloaded", { n, worked: false });
      p.loads.clear();
      if (!quiet) say(p, words ? "failed" : "gone", { words });
    }
    byNumber[kind].clear();
    for (const [ask, p] of asks) if (p.kind === kind) asks.delete(ask);
    if (kind !== "web") return;
    for (const n of brought.keys()) settled(brought, n, { error: words ?? "The browser's process ended." });
    if (!quiet) for (const id of curious) webSaid({ id, is: "gone", words });
    if (!quiet) curious.clear();
  }
  /** Extensions are given to an engine when it starts. So for others the websites' one starts again, and each page goes to where it was. */
  function have(all: string[]) {
    if (all.length === extensions.length && all.every((folder, i) => folder === extensions[i])) return;
    extensions = all;
    unloaded.clear();
    if (lives.web.is === "off") return;
    const there = [...pages.values()].filter((p) => p.kind === "web" && (p.number !== undefined || waiting(p)));
    const back = there.map((p) => [p, p.going ?? (p.failed ? p.lost : p.url)] as const);
    ended("web", undefined, true);
    for (const [p, url] of back) {
      again(p);
      if (!blank(url)) void go(p, url);
    }
  }
  /** Says what became of the extensions to who asked. */
  function loaded() {
    for (const id of curious) webSaid({ id, is: "extensions", all: extensions.map((name) => (unloaded.has(name) ? { error: unloaded.get(name)!.words } : { name })) });
    curious.clear();
  }
  /** Answers an order that waits. */
  const settled = (from: typeof brought, n: number, more: Said) => {
    const who = from.get(n);
    if (who && from.delete(n)) webSaid({ id: who.id, is: "answer", n: who.n, ...more });
  };
  const forget = (p: Page, why: string) => {
    for (const [id, c] of calls) {
      if (c.page !== p) continue;
      calls.delete(id);
      c.fail(new Error(why));
    }
  };

  // ── A page ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const say = (p: Page, is: string, more: Said = {}) => webSaid({ id: p.id, is, ...more });
  const siteFor = (p: Page) => (p.files ? `http://${p.files.host}` : "");
  /** What names the page's own site names the file instead: nobody else knows that site, and it is another one tomorrow. */
  const tidy = (p: Page, s: string) => (p.files ? s.replaceAll(`${siteFor(p)}/`, `${pathToFileURL(p.root)}/`) : s);

  /** Tells the engine something about the page, once the engine has it. */
  const order = (p: Page, make: (page: number) => Record<string, unknown>) => {
    const now = () => tell(p.kind, make(p.number!));
    if (p.number === undefined) p.held.push(now);
    else now();
  };
  const made = (p: Page) => {
    const ask = ++count;
    asks.set(ask, p);
    p.fresh = true;
    tell(p.kind, { open: { ask, size: UNSEEN } });
  };
  const waiting = (p: Page) => [...asks.values()].includes(p);
  /** A page in the next engine for one whose own is gone. */
  const again = (p: Page) => {
    made(p);
    if (!p.inspected) return;
    order(p, (page) => ({ inspect: { page, on: true } }));
    void ask(p, "Network.enable").catch(() => undefined);
  };
  const known = (p: Page, number: number) => {
    p.number = number;
    byNumber[p.kind].set(number, p);
    notice({ kind: p.kind, page: number, view: p.id });
    for (const now of p.held.splice(0)) now();
  };
  const drop = (p: Page) => {
    p.closed = true;
    pages.delete(p.id);
    if (p.files) sites.delete(p.files.host);
    if (p.number !== undefined) byNumber[p.kind].delete(p.number);
    forget(p, "The page is closed.");
  };

  /** The address as the engine has it. A file that the page's site doesn't give out gets another site. */
  async function engineUrl(p: Page, url: string): Promise<string> {
    if (!url.startsWith(OWN)) return url;
    const rest = url.slice(OWN.length);
    const name = pathOf(`/${rest.split(/[?#]/)[0]}`) ?? "";
    if (!p.files || !(await pageFile(p.root, p.files.first, name))) {
      if (p.files) sites.delete(p.files.host);
      p.files = { host: `p-${randomBytes(16).toString("hex")}${FILES}`, first: name };
      sites.set(p.files.host, p);
    }
    return `${siteFor(p)}/${rest}`;
  }
  async function go(p: Page, url: string) {
    p.begun = true;
    p.going = url;
    const to = await engineUrl(p, url);
    // Another address came meanwhile, or it was closed.
    if (p.closed || p.going !== url) return;
    p.going = URL.canParse(to) ? new URL(to).href : to;
    p.failed = false;
    order(p, (page) => ({ go: { page, url: to } }));
  }

  // ── Its developer tools ──────────────────────────────────────────────────────────────────────────────────────────

  const ask = (p: Page, method: string, params: object = {}, site?: string) =>
    new Promise<Said>((done, fail) => {
      const id = ++count;
      calls.set(id, { page: p, done, fail });
      order(p, (page) => ({ tools: { page, message: { id, method, params }, ...(site === undefined ? {} : { site }) } }));
    });
  /** What an expression gives in the app's own world of the page. */
  async function evaluate(p: Page, expression: string): Promise<unknown> {
    for (let again = false; ; again = true) {
      const { frameTree } = (await ask(p, "Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
      const { executionContextId: contextId } = await ask(p, "Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: WORLD });
      try {
        const r = (await ask(p, "Runtime.evaluate", { contextId, expression, awaitPromise: true, returnByValue: true })) as { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "The script failed.");
        return r.result?.value;
      } catch (e) {
        // The page went on between the two, so nothing ran.
        if (again || !/Cannot find context/.test((e as Error).message)) throw e;
      }
    }
  }
  async function picture(p: Page): Promise<Said> {
    const [width, height, x, y, dots] = (await evaluate(p, "[innerWidth, innerHeight, scrollX, scrollY, devicePixelRatio]")) as number[];
    const scale = Math.min(1, SIDE / (Math.max(width, height) * dots));
    const { data } = await ask(p, "Page.captureScreenshot", { format: "jpeg", quality: 80, clip: { x, y, width, height, scale } });
    return { jpeg: data, width: Math.round(width * dots * scale), height: Math.round(height * dots * scale) };
  }

  // ── What the browser wants ───────────────────────────────────────────────────────────────────────────────────────

  const answer = (p: Page, n: number, what: Promise<Said>) =>
    void what.then(
      (more) => say(p, "answer", { n, ...more }),
      (e: Error) => say(p, "answer", { n, error: e.message }),
    );
  /** The site a press or words are for, as the engine knows it. */
  const meant = (p: Page, site: string) => (site === siteOfOwn ? siteFor(p) : siteOf(site));
  const siteOfOwn = OWN.replace(/\/$/, "");
  /** Keys go nowhere in a page without the focus. */
  const focus = (p: Page) => order(p, (page) => ({ focus: { page, on: true } }));

  function open(o: Extract<{ id: string } & WebOrder, { do: "open" | "opened" }>) {
    const kind = o.do === "open" ? o.kind : (pages.get(o.of)?.kind ?? "local");
    const p: Page = { id: o.id, kind, root: o.root, held: [], closed: false, begun: false, fresh: false, url: "", failed: false, lost: "", came: false, loading: false, back: false, forward: false, loads: new Set() };
    pages.set(p.id, p);
    if (o.do === "opened") {
      p.begun = true;
      return known(p, o.window);
    }
    if (o.do === "open" && kind === "web") have(o.way?.extensions ?? []);
    if (kind === "web" && unkept) say(p, "unkept", { words: unkept });
    made(p);
    if (!blank(o.url)) void go(p, o.url);
  }

  function ordered(o: { id: string } & WebOrder): void {
    if (o.do === "open" || o.do === "opened") return open(o);
    // The profile's own page, which the engine doesn't need. Who adds an extension waits for it, so the engine has to run.
    if (o.do === "keep") {
      const all = o.way?.extensions ?? [];
      have(all);
      if (!all.length) return;
      curious.add(o.id);
      return lives.web.is === "on" ? loaded() : step("web", { type: "begin" });
    }
    if (o.do === "cookies") {
      brought.set(++count, o);
      return tell("web", { cookies: { n: count, all: o.cookies.map(engineCookie) } });
    }
    if (o.do === "clear") {
      curious.delete(o.id);
      // All that websites keep is in the engine's memory, but for what the app keeps, which it clears then.
      ended("web");
      clears.set(++count, o);
      return notice({ kind: "web", clear: count });
    }
    // Also while no page is open.
    if (o.do === "extensions") return have(o.all);
    const p = pages.get(o.id);
    if (o.do === "close") curious.delete(o.id);
    if (!p) return;
    // Its engine ended. It gets a page in the next one.
    if ((o.do === "go" || o.do === "reload") && p.number === undefined && !waiting(p)) {
      again(p);
      if (o.do === "reload") return void go(p, p.url);
    }
    switch (o.do) {
      case "go":
        return void go(p, o.url);
      case "back":
      case "forward":
      case "reload":
      case "stop":
        return order(p, (page) => ({ move: { page, to: o.do } }));
      case "close":
        if (p.number !== undefined) order(p, (page) => ({ close: { page } }));
        return drop(p);
      case "find":
        return order(p, (page) => ({ find: { page, text: o.words, back: o.back } }));
      case "find-stop":
        return order(p, (page) => ({ "find-stop": { page } }));
      case "zoom":
        return order(p, (page) => ({ zoom: { page, to: o.to } }));
      case "mute":
        return order(p, (page) => ({ mute: { page, on: o.on } }));
      case "select-all":
        focus(p);
        return order(p, (page) => ({ edit: { page, what: "select-all", site: siteOf(p.url) } }));
      case "run":
        return answer(p, o.n, evaluate(p, `(async () => {${o.script}\n})()`).then((v) => ({ text: tidy(p, text(v)) })));
      case "picture":
        return answer(p, o.n, picture(p));
      case "inspect":
        p.inspected = o.on;
        return order(p, (page) => ({ inspect: { page, on: o.on } }));
      case "tools":
        return answer(p, o.n, ask(p, o.method, o.params).then((result) => ({ result: NAMES_IT.test(o.method) ? tidied(p, result) : result })));
      case "press": {
        focus(p);
        const at = { x: o.x, y: o.y };
        const [button, clickCount] = ["left", Math.min(3, Math.max(1, o.clicks))];
        // One that comes too late for its site is left out, which the browser finds out by itself.
        for (const [type, more] of [["mouseMoved", {}], ["mousePressed", { button, clickCount }], ["mouseReleased", { button, clickCount }]] as const) void ask(p, "Input.dispatchMouseEvent", { type, ...at, ...more }, meant(p, o.site)).catch(() => undefined);
        return;
      }
      case "type":
        focus(p);
        return void ask(p, "Input.insertText", { text: o.text }, meant(p, o.site)).catch(() => undefined);
      case "enter":
        focus(p);
        for (const type of ["keyDown", "keyUp"]) void ask(p, "Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) }, meant(p, o.site)).catch(() => undefined);
        return;
      case "save":
        return order(p, (page) => ({ save: { page, n: o.n, to: o.to } }));
      case "drop":
        p.loads.delete(o.n);
        return order(p, (page) => ({ drop: { page, n: o.n } }));
      case "allow":
        return order(p, (page) => ({ allow: { page, n: o.n, yes: o.yes, ...(o.place ? { place: o.place } : {}), ...(o.text === undefined ? {} : { text: o.text }) } }));
      case "notifies":
        return order(p, (page) => ({ notifies: { page, site: o.site } }));
      case "noticed":
        return order(p, (page) => ({ noticed: { page, n: o.n, clicked: o.clicked } }));
      case "sign-in":
        return order(p, (page) => ({ "sign-in": { page, n: o.n, given: o.given } }));
    }
  }
  const tidied = (p: Page, o: Said): Said => (p.files ? (JSON.parse(tidy(p, JSON.stringify(o))) as Said) : o);

  // ── What the engine says ─────────────────────────────────────────────────────────────────────────────────────────

  /** Why nobody was there, which only the proxy knows: its answers are empty, and Chromium says that of any server's. */
  const missed = (p: Page, url: string) => {
    if (p.files && siteOf(url) === siteFor(p)) return "missing";
    return (p.kind === "local" ? ownNow : fromPartition("persist:browser").way)?.failed(url) ?? null;
  };
  const failed = (p: Page, url: string) => void Object.assign(p, { failed: true, lost: url, going: undefined, came: false });
  const nobody = (p: Page, url: string, why: keyof typeof WORDS) => {
    failed(p, url);
    say(p, "unreachable", { url: tidy(p, url), why, words: WORDS[why] });
  };

  function happened(p: Page, m: Said): void {
    const url = text(m.url);
    // What the blank page before the first address does. Once a page has been there, a blank one is a page like any other: whoever
    // opened a window can send it there and write in it, and that mustn't stand under the address it had.
    const before = blank(url) && p.fresh && (!p.begun || !blank(p.going ?? ""));
    const late = url === p.lost && p.going !== undefined && p.going !== url;
    switch (m.said) {
      case "at":
        [p.loading, p.back, p.forward] = [m.loading === true, m.back === true && !p.alone, m.forward === true];
        if (!p.begun) return;
        if (p.loading) p.failed = false;
        else if (before && p.going) return;
        // It went to another place on the same page, or was stopped.
        else if (p.came) {
          p.came = false;
          say(p, "loaded", { url: tidy(p, p.url) });
        }
        return say(p, "at", { url: tidy(p, p.failed ? "" : p.loading ? (p.going ?? url) : url), loading: p.loading, back: p.back, forward: p.forward });
      case "arrived": {
        if (before || late || p.failed) return;
        const [sent, loading, other] = [p.going, p.loading, url !== p.url];
        [p.going, p.url, p.lost, p.came, p.fresh] = [undefined, url, "", loading, false];
        // What is before the first page is the blank one, where nobody goes back to.
        if (p.alone === undefined) void ask(p, "Page.resetNavigationHistory").catch(() => undefined);
        if (other || p.alone === undefined) p.alone = p.alone === undefined;
        // The address shown is that of the page that is seen, so it is said now and not once it has loaded.
        say(p, "arrived", { url: tidy(p, url) });
        // Another place on the same page, which doesn't load.
        if (loading) return;
        return sent === undefined ? say(p, "at", { url: tidy(p, url), loading, back: p.back, forward: p.forward }) : say(p, "loaded", { url: tidy(p, url) });
      }
      case "loaded": {
        // Of the page that is there, and of no other: Chromium says it of its own page about a failure too.
        if (p.failed || p.going !== undefined || url !== p.url) return;
        p.came = false;
        return say(p, "loaded", { url: tidy(p, url) });
      }
      case "unreachable": {
        if (m.code === ABORTED) {
          // Something else came of it than a page. One that another address took the place of isn't the last one.
          if (p.going !== url) return;
          p.going = undefined;
          return say(p, "at", { url: "", loading: false, back: p.back, forward: p.forward });
        }
        if (late) return;
        const why = missed(p, url);
        if (why) return nobody(p, url, why);
        failed(p, url);
        return say(p, "unreachable", { url: tidy(p, url), code: m.code, words: text(m.words) });
      }
      case "title":
        return p.begun && !p.failed && p.going === undefined ? say(p, "title", { title: tidy(p, text(m.title)) }) : undefined;
      case "console":
        return say(p, "console", { level: m.level, text: tidy(p, text(m.text)), source: tidy(p, text(m.source)), line: m.line });
      case "found":
        return say(p, "found", { any: Number(m.matches) > 0, matches: m.matches, at: m.at });
      case "asks":
        return say(p, "asks", { n: m.n, what: m.what, from: m.from });
      case "notice":
        return say(p, "notice", { n: m.n, title: m.title, body: m.body, silent: m.silent, from: m.from });
      case "sign-in":
        return say(p, "sign-in", { n: m.n, from: m.from });
      case "download":
        p.loads.add(Number(m.n));
        return say(p, "download", { n: m.n, url, name: m.name, size: m.size });
      case "downloading":
        return say(p, "downloading", { n: m.n, got: m.got, of: m.of });
      case "downloaded":
        p.loads.delete(Number(m.n));
        return say(p, "downloaded", { n: m.n, worked: m.worked });
      case "crashed":
        forget(p, "The page's process ended.");
        return say(p, "gone");
      case "closed":
        // Before it is dropped, as closing it tells the engine nothing then.
        say(p, "closed");
        return drop(p);
      case "refused":
        if (m.what === "address") {
          if (p.going === url) p.going = undefined;
          return say(p, "refused", { url: tidy(p, url) });
        }
        return say(p, "console", { level: "warning", text: `[blocked] The browser refused this page: ${text(m.what)}${url ? ` ${tidy(p, url)}` : ""}` });
    }
  }

  /** What the window heard from an engine (`app:engine-said`). */
  function said(a: Record<string, unknown>): void {
    if (a.kind === "own") return a.wanted === true ? startOwn() : undefined;
    const kind: Kind = a.kind === "web" ? "web" : "local";
    if (typeof a.run === "number" && a.run !== runs[kind]) return;
    if (a.ended === true) {
      // One for websites that never came may be one that the system didn't lock in: it says so by not starting.
      const never = kind === "web" && lives.web.is === "starting";
      return ended(kind, a.why === "certificates" ? t("certificatesUnread") : a.why === "libraries" ? t("librariesMissing") : kind === "web" && extensions.length ? t("extensionsEnd") : never ? t("websitesClosed") : undefined);
    }
    // They are written down again, after a time when they weren't.
    if (kind === "web" && a.kept === true) {
      unkept = "";
      return fromPartition("persist:browser").kept();
    }
    if (kind === "web" && typeof a.unkept === "string") {
      unkept = text(a.unkept) || "They can't be kept.";
      for (const p of pages.values()) if (p.kind === "web") say(p, "unkept", { words: unkept });
      return;
    }
    if (typeof a.cleared === "number") return settled(clears, a.cleared, typeof a.error === "string" ? { error: a.error } : {});
    const number = Number(a.page);
    const tools = a.tools as { id?: number; method?: string; params?: Said; result?: Said; error?: { message?: string } } | undefined;
    if (tools && typeof tools === "object") {
      const call = tools.id === undefined ? undefined : calls.get(tools.id);
      // Only the page that was asked answers.
      if (tools.id !== undefined && call?.page === byNumber[kind].get(number) && call) {
        calls.delete(tools.id);
        return tools.error ? call.fail(new Error(text(tools.error.message) || "The page didn't answer.")) : call.done(tools.result ?? {});
      }
      const p = byNumber[kind].get(number);
      if (!p || typeof tools.method !== "string") return;
      return say(p, "tools", { method: tools.method, params: tools.method.startsWith("Network.") ? tidied(p, tools.params ?? {}) : (tools.params ?? {}) });
    }
    const m = a.said as Said | undefined;
    if (!m || typeof m !== "object") return;
    if (m.said === "ready") {
      step(kind, { type: "ready" });
      return kind === "web" ? loaded() : undefined;
    }
    if (kind === "web" && m.said === "extension-refused") {
      const folder = extensions[Number(m.n)];
      if (folder !== undefined) unloaded.set(folder, { why: m.why === "changed" ? "changed" : "other", words: m.why === "changed" ? t("extensionChanged") : m.why === "version" ? t("extensionOld") : m.why === "load" ? t("extensionNoStart") : t("extensionManifest") });
      return;
    }
    if (kind === "web" && m.said === "extension-stopped") {
      const text = `The background of an extension was stopped: ${m.why === "memory" ? "it took too much memory" : m.why === "silent" ? "it was busy and no longer answered" : "it kept the processor busy for too long"}. It starts again when it is needed.`;
      for (const p of pages.values()) if (p.kind === "web") say(p, "console", { level: "warning", text, source: "", line: 0 });
      return;
    }
    if (m.said === "took") return settled(brought, Number(m.n), m.refused === 0 ? { refused: [] } : unkept ? { error: unkept } : { refused: [m.refused] });
    if (m.said === "opened") {
      const p = asks.get(Number(m.ask));
      if (p) {
        asks.delete(Number(m.ask));
        // It was closed before it was there.
        if (p.closed) return tell(kind, { close: { page: number } });
        return known(p, number);
      }
      const by = byNumber[kind].get(Number(m.by));
      if (by) say(by, "window", { url: tidy(by, text(m.url)), pressed: true, window: number });
      // Nobody wanted it.
      if (!byNumber[kind].has(number)) tell(kind, { close: { page: number } });
      return;
    }
    const p = byNumber[kind].get(number);
    if (p) happened(p, m);
  }

  return {
    ordered,
    said,
    /** Why the engine that is there couldn't load the extension in this folder. */
    unloaded: (folder: string) => unloaded.get(folder)?.why,
    /** What the extension that was in this folder had stored is forgotten. */
    forget: (folder: string): void => notice({ kind: "web", forget: path.basename(folder) }),
    /** Where a page's files are, as scripts in it see it. */
    site: (id: string): string => (pages.get(id) ? siteFor(pages.get(id)!) : ""),
  };
}

/** The path in an address, without the `/` it begins with. Null for one that nobody can read. */
function pathOf(at: string): string | null {
  try {
    return decodeURIComponent(at.replace(/^\//, ""));
  } catch {
    return null;
  }
}
