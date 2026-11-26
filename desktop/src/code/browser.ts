/**
 * The agent's browser (docs/product/desktop.md#the-agent-browser): a window the agent drives to check the user's own
 * dev server or a page in the project (open, read, click, type, screenshot, console). One per project, shown beside
 * the app so the user sees what it does, in a session of its own (no cookies or storage shared with the app or the
 * user's browser, nothing kept on disk), with every permission refused, no downloads, no pop-ups, and every page it
 * goes to checked by `pageAllowed` (this computer or the project only).
 */

import { realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { BrowserWindow, session, type Session } from "electron";

import { READ_SCRIPT, findScript, normalizeAddress, pageAllowed } from "./browser-rules.js";
import { ToolError, resolveInside } from "./rules.js";
import type { Project, ToolResult } from "./tools.js";

export const BROWSER_TOOLS = new Set(["browser_open", "browser_read", "browser_screenshot", "browser_click", "browser_type", "browser_console"]);

interface Tab {
  win: BrowserWindow;
  root: string;
  console: string[];
}
const tabs = new Map<string, Tab>();
/** Where scripts run in a page: a world of our own, apart from the page's scripts. */
const WORLD = 1077;
let shared: Session | null = null;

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

async function tabFor(p: Project & { id: string; name?: string }): Promise<Tab> {
  const old = tabs.get(p.id);
  if (old && !old.win.isDestroyed()) return old;
  const root = await realpath(p.root);
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    title: `Agent browser · ${p.name ?? "project"}`,
    webPreferences: { session: browserSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  const tab: Tab = { win, root, console: [] };
  const log = (line: string) => {
    tab.console.push(line.slice(0, 2000));
    if (tab.console.length > 300) tab.console.splice(0, tab.console.length - 300);
  };
  const wc = win.webContents;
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
  win.on("closed", () => tabs.delete(p.id));
  tabs.set(p.id, tab);
  return tab;
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for the page to stop loading (at most `ms`), then a moment for scripts to draw. */
async function loaded(win: BrowserWindow, ms = 15_000) {
  const wc = win.webContents;
  if (wc.isLoading())
    await Promise.race([new Promise<void>((r) => wc.once("did-stop-loading", () => r())), settle(ms)]);
  await settle(300);
}

async function inPage<T>(tab: Tab, code: string): Promise<T> {
  const raw = (await tab.win.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])) as unknown;
  return JSON.parse(String(raw)) as T;
}

const need = (tab: Tab | undefined) => {
  if (!tab || tab.win.isDestroyed() || !tab.win.webContents.getURL()) throw new ToolError("No page is open in the agent's browser. Open one with browser_open first.");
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

/** Runs one browser tool for the project's agent. */
export async function browserTool(p: Project & { id: string; name?: string }, name: string, a: Record<string, unknown>): Promise<ToolResult> {
  if (!BROWSER_TOOLS.has(name)) throw new ToolError(`Unknown tool ${name}.`);
  if (name === "browser_open") {
    const raw = normalizeAddress(String(a.url ?? ""));
    const tab = await tabFor(p);
    // A path in the project ("index.html") opens as a file.
    const asFile = !/^[a-z]+:/i.test(raw) && raw ? pathToFileURL(resolveInside(tab.root, raw)).toString() : raw;
    const url = pageAllowed(asFile, tab.root);
    if (!url) throw new ToolError("The agent's browser opens only this computer's servers (http://localhost:3000, 127.0.0.1) and files in the project. For other sites use fetch_url.");
    const from = tab.console.length;
    if (!tab.win.isVisible()) tab.win.showInactive();
    await tab.win.webContents.loadURL(url).catch((e: unknown) => {
      throw new ToolError(`Couldn't open ${url}: ${e instanceof Error ? e.message : String(e)}. Is the dev server running?`);
    });
    await loaded(tab.win);
    return { output: `${await readPage(tab)}${errorsSince(tab, from)}` };
  }
  const tab = need(tabs.get(p.id));
  const wc = tab.win.webContents;
  switch (name) {
    case "browser_read":
      return { output: await readPage(tab) };
    case "browser_screenshot": {
      const img = await wc.capturePage();
      const size = img.getSize();
      const shot = size.width > 1280 ? img.resize({ width: 1280 }) : img;
      return { output: `Screenshot of ${wc.getURL()} (${size.width}×${size.height})`, image: shot.toDataURL() };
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
      await loaded(tab.win);
      return { output: `${name === "browser_click" ? "Clicked" : "Typed"}. The page now:\n\n${await readPage(tab)}${errorsSince(tab, from)}` };
    }
  }
  throw new ToolError(`Unknown tool ${name}.`);
}

/** Closes a project's browser window (the project removed). */
export function closeBrowser(projectId?: string): void {
  for (const [id, t] of tabs) if (!projectId || id === projectId) if (!t.win.isDestroyed()) t.win.destroy();
}
