/**
 * The agent's browser (docs/product/desktop.md#the-agent-browser): a page the agent drives to check the user's own
 * dev server or a page in the project (open, read, click, type, screenshot, console). One per project, docked in the
 * Code Inspector's **Browser** panel so the user sees what it does, in a session of its own (no cookies or storage
 * shared with the app or the user's browser, nothing kept on disk), with every permission refused, no downloads, no
 * pop-ups, and every page it goes to checked by `pageAllowed` (this computer or the project only).
 *
 * The page is a WebContentsView. While the panel shows it, the view sits in the app window over the panel's area;
 * otherwise it lives in a hidden holder window of its own (1280×860), so the agent can keep using it with the
 * panel closed, another project shown, or no app window at all.
 */

import { realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { BrowserWindow, WebContentsView, session, type Session } from "electron";

import { READ_SCRIPT, dockRect, findScript, normalizeAddress, pageAllowed, type ViewOp } from "./browser-rules.js";
import { ToolError, resolveInside } from "./rules.js";
import type { Project, ToolResult } from "./tools.js";

export const BROWSER_TOOLS = new Set(["browser_open", "browser_read", "browser_screenshot", "browser_click", "browser_type", "browser_console"]);

/** What the Browser panel shows about a project's page (`code:browser-state` events, `state` answers). */
export interface BrowserState {
  project: string;
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Set when the agent opened a page, so the workspace can show the panel. */
  opened?: boolean;
}

interface Tab {
  project: string;
  view: WebContentsView;
  holder: BrowserWindow;
  /** The app window the view is docked in, or null while it is in its holder. */
  docked: BrowserWindow | null;
  root: string;
  console: string[];
}
const tabs = new Map<string, Tab>();
/** Where scripts run in a page: a world of our own, apart from the page's scripts. */
const WORLD = 1077;
const HIDDEN = { x: 0, y: 0, width: 1280, height: 860 };
let shared: Session | null = null;
let emit: (s: BrowserState) => void = () => {};

/** Where page changes go (host.ts sends them to the app windows). */
export function setBrowserEmitter(fn: (s: BrowserState) => void): void {
  emit = fn;
}

/** The browser's session: in memory only, every permission refused, downloads cancelled. */
function browserSession(): Session {
  if (shared) return shared;
  const s = session.fromPartition("agent-browser");
  s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  s.setPermissionCheckHandler(() => false);
  s.on("will-download", (e) => e.preventDefault());
  shared = s;
  return s;
}

function stateOf(project: string, tab: Tab | undefined, opened?: boolean): BrowserState {
  const wc = tab && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
  const url = wc?.getURL() ?? "";
  return {
    project,
    open: !!url,
    url,
    title: wc?.getTitle() ?? "",
    loading: wc?.isLoading() ?? false,
    canGoBack: wc?.navigationHistory.canGoBack() ?? false,
    canGoForward: wc?.navigationHistory.canGoForward() ?? false,
    ...(opened ? { opened } : {}),
  };
}

async function tabFor(p: Project & { id: string; name?: string }): Promise<Tab> {
  const old = tabs.get(p.id);
  if (old) return old;
  const root = await realpath(p.root);
  const holder = new BrowserWindow({
    ...HIDDEN,
    show: false,
    title: `Agent browser · ${p.name ?? "project"}`,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
  });
  const view = new WebContentsView({
    webPreferences: { session: browserSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, backgroundThrottling: false },
  });
  holder.contentView.addChildView(view);
  view.setBounds(HIDDEN);
  const tab: Tab = { project: p.id, view, holder, docked: null, root, console: [] };
  const log = (line: string) => {
    tab.console.push(line.slice(0, 2000));
    if (tab.console.length > 300) tab.console.splice(0, tab.console.length - 300);
  };
  const wc = view.webContents;
  // Every page it goes to, by a link, a redirect or a script, stays on this computer or in the project.
  const guard = (e: { preventDefault: () => void }, url: string) => {
    if (!pageAllowed(url, root)) {
      e.preventDefault();
      log(`[blocked] Not opened: ${url} (the agent's browser only opens this computer's servers and the project's files)`);
    }
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
  wc.on("will-frame-navigate", (e) => {
    if (e.isMainFrame) guard(e, e.url);
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (pageAllowed(url, root)) void wc.loadURL(url);
    return { action: "deny" };
  });
  wc.on("console-message", (e) => log(`[${e.level}] ${e.message}${e.sourceId ? ` (${e.sourceId}:${e.lineNumber})` : ""}`));
  wc.on("did-fail-load", (_e, code, desc, url, main) => main && code !== -3 && log(`[load failed] ${url}: ${desc} (${code})`));
  wc.on("render-process-gone", (_e, d) => log(`[page crashed] ${d.reason}`));
  const changed = () => emit(stateOf(p.id, tab));
  for (const ev of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"] as const) wc.on(ev as "did-stop-loading", changed);
  tabs.set(p.id, tab);
  return tab;
}

/** Back into the hidden holder, at desktop size. */
function undock(tab: Tab) {
  if (!tab.docked) return;
  if (!tab.docked.isDestroyed()) tab.docked.contentView.removeChildView(tab.view);
  tab.docked = null;
  if (!tab.holder.isDestroyed()) {
    tab.holder.contentView.addChildView(tab.view);
    tab.view.setBounds(HIDDEN);
  }
}

function destroy(tab: Tab) {
  undock(tab);
  tabs.delete(tab.project);
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  if (!tab.holder.isDestroyed()) tab.holder.destroy();
  emit(stateOf(tab.project, undefined));
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for the page to stop loading (at most `ms`), then a moment for scripts to draw. */
async function loaded(tab: Tab, ms = 15_000) {
  const wc = tab.view.webContents;
  if (wc.isLoading())
    await Promise.race([new Promise<void>((r) => wc.once("did-stop-loading", () => r())), settle(ms)]);
  await settle(300);
}

async function inPage<T>(tab: Tab, code: string): Promise<T> {
  const raw = (await tab.view.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])) as unknown;
  return JSON.parse(String(raw)) as T;
}

const need = (tab: Tab | undefined) => {
  if (!tab || tab.view.webContents.isDestroyed() || !tab.view.webContents.getURL()) throw new ToolError("No page is open in the agent's browser. Open one with browser_open first.");
  return tab;
};

async function readPage(tab: Tab): Promise<string> {
  const r = await inPage<{ title: string; url: string; text: string; items: string[] }>(tab, READ_SCRIPT);
  return `${r.title || "(no title)"}\n${r.url}\n\n${r.text || "(no text)"}\n\nElements (click or type into them by ref):\n${r.items.join("\n") || "(none)"}`;
}

const errorsSince = (tab: Tab, from: number) => {
  const errs = tab.console.slice(from).filter((l) => /^\[(error|blocked|load failed|page crashed)/.test(l));
  return errs.length ? `\n\nConsole errors:\n${errs.slice(-20).join("\n")}` : "";
};

/** Loads an address the agent or the user typed: this computer's servers, or a path or file URL in the project. */
async function openAddress(tab: Tab, address: string): Promise<string> {
  const raw = normalizeAddress(address);
  // A path in the project ("index.html") opens as a file.
  const asFile = !/^[a-z]+:/i.test(raw) && raw ? pathToFileURL(resolveInside(tab.root, raw)).toString() : raw;
  const url = pageAllowed(asFile, tab.root);
  if (!url) throw new ToolError("The agent's browser opens only this computer's servers (http://localhost:3000, 127.0.0.1) and files in the project. For other sites use fetch_url.");
  await tab.view.webContents.loadURL(url).catch((e: unknown) => {
    throw new ToolError(`Couldn't open ${url}: ${e instanceof Error ? e.message : String(e)}. Is the dev server running?`);
  });
  await loaded(tab);
  return url;
}

/** Runs one browser tool for the project's agent. */
export async function browserTool(p: Project & { id: string; name?: string }, name: string, a: Record<string, unknown>): Promise<ToolResult> {
  if (!BROWSER_TOOLS.has(name)) throw new ToolError(`Unknown tool ${name}.`);
  if (name === "browser_open") {
    const tab = await tabFor(p);
    const from = tab.console.length;
    await openAddress(tab, String(a.url ?? ""));
    emit(stateOf(p.id, tab, true));
    return { output: `${await readPage(tab)}${errorsSince(tab, from)}` };
  }
  const tab = need(tabs.get(p.id));
  const wc = tab.view.webContents;
  switch (name) {
    case "browser_read":
      return { output: await readPage(tab) };
    case "browser_screenshot": {
      // stayHidden: the holder window is never shown, and the page still draws for the capture.
      const img = await wc.capturePage(undefined, { stayHidden: true });
      // Resized to its page size (getSize is in page pixels; a 2x screen's capture holds twice that), longest
      // side at most 1568 (models scale anything bigger down), as JPEG: a PNG of a busy page can be megabytes
      // in every later request.
      const size = img.getSize();
      const fit = Math.min(1, 1568 / Math.max(size.width, size.height));
      const shot = img.resize({ width: Math.round(size.width * fit), height: Math.round(size.height * fit), quality: "good" });
      return { output: `Screenshot of ${wc.getURL()} (${size.width}×${size.height})`, image: `data:image/jpeg;base64,${shot.toJPEG(80).toString("base64")}` };
    }
    case "browser_console": {
      const lines = tab.console.slice(-Math.min(300, Math.max(1, Number(a.lines) || 100)));
      return { output: lines.length ? lines.join("\n") : "Nothing in the console." };
    }
    case "browser_click":
    case "browser_type": {
      const target = { ref: a.ref === undefined ? undefined : String(a.ref), selector: typeof a.selector === "string" ? a.selector : undefined, text: typeof a.text === "string" && name === "browser_click" ? a.text : undefined };
      if (!target.ref && !target.selector && !target.text) throw new ToolError("Say which element: its ref from browser_read, a CSS selector, or (to click) its text.");
      const from = tab.console.length;
      const at = await inPage<{ x: number; y: number; error?: string }>(tab, findScript(target, name === "browser_type"));
      if (at.error) throw new ToolError(at.error);
      if (name === "browser_click") {
        // Real mouse events, as a person's click would send.
        wc.sendInputEvent({ type: "mouseDown", x: at.x, y: at.y, button: "left", clickCount: 1 });
        wc.sendInputEvent({ type: "mouseUp", x: at.x, y: at.y, button: "left", clickCount: 1 });
      } else {
        const text = String(a.value ?? "");
        if (a.clear !== false) {
          wc.sendInputEvent({ type: "mouseDown", x: at.x, y: at.y, button: "left", clickCount: 3 });
          wc.sendInputEvent({ type: "mouseUp", x: at.x, y: at.y, button: "left", clickCount: 3 });
          wc.selectAll();
        }
        await wc.insertText(text);
        if (a.submit === true) {
          wc.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
          wc.sendInputEvent({ type: "char", keyCode: "\r" });
          wc.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
        }
      }
      await settle(400);
      await loaded(tab);
      return { output: `${name === "browser_click" ? "Clicked" : "Typed"}. The page now:\n\n${await readPage(tab)}${errorsSince(tab, from)}` };
    }
  }
  throw new ToolError(`Unknown tool ${name}.`);
}

/**
 * The Browser panel's requests from an app window: dock the view over the panel (or take it back), and the user's
 * own back, forward, reload, address and close. Addresses go through the same rules as the agent's.
 */
export async function browserView(p: Project & { id: string; name?: string }, win: BrowserWindow, op: ViewOp): Promise<BrowserState> {
  if (op.op === "open") {
    const tab = await tabFor(p);
    await openAddress(tab, op.url);
    return stateOf(p.id, tab);
  }
  const tab = tabs.get(p.id);
  if (!tab) return stateOf(p.id, undefined);
  const wc = tab.view.webContents;
  switch (op.op) {
    case "dock": {
      const rect = dockRect(op.rect, win.webContents.getZoomFactor(), win.getContentBounds());
      if (!rect || !wc.getURL()) {
        undock(tab);
        break;
      }
      // One docked page per window: the project shown before goes back to its holder.
      for (const t of tabs.values()) if (t !== tab && t.docked === win) undock(t);
      if (tab.docked !== win) {
        undock(tab);
        if (!tab.holder.isDestroyed()) tab.holder.contentView.removeChildView(tab.view);
        win.contentView.addChildView(tab.view);
        tab.docked = win;
        win.once("closed", () => tab.docked === win && undock(tab));
      }
      tab.view.setBounds(rect);
      break;
    }
    case "undock":
      undock(tab);
      break;
    case "back":
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      break;
    case "forward":
      if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      break;
    case "reload":
      wc.reload();
      break;
    case "close":
      destroy(tab);
      return stateOf(p.id, undefined);
  }
  return stateOf(p.id, tab);
}

/** Closes a project's browser (the project removed), or every one (the app quitting). */
export function closeBrowser(projectId?: string): void {
  for (const t of [...tabs.values()]) if (!projectId || t.project === projectId) destroy(t);
}
