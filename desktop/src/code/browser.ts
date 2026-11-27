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
import {
  AUDIT_SCRIPT,
  BODY_CHARS,
  MAX_NET_ENTRIES,
  auditCategories,
  auditReport,
  heapSummary,
  networkDetail,
  networkList,
  profileSummary,
  redactHeaders,
  type CpuProfile,
  type HeapSnapshot,
  type NetEntry,
  type PageFacts,
} from "./browser-devtools.js";
import { ToolError, resolveInside } from "./rules.js";
import type { Project, ToolResult } from "./tools.js";

export const BROWSER_TOOLS = new Set([
  "browser_open",
  "browser_read",
  "browser_screenshot",
  "browser_click",
  "browser_type",
  "browser_console",
  "browser_network",
  "browser_performance",
  "browser_heap",
  "browser_audit",
]);

/** A heap snapshot bigger than this isn't read (it would take the main process's memory with it). */
const MAX_HEAP_SNAPSHOT_CHARS = 300_000_000;
/** The longest CPU profile `browser_performance` records. */
const MAX_PROFILE_SECONDS = 30;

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
  /** The page's requests, recorded through the DevTools Protocol from the moment the tab opens (browser_network). */
  net: NetEntry[];
  /** Each logged request's DevTools id, for its body. */
  netIds: Map<string, string>;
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
  const url = pageUrl(wc?.getURL());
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

/** The page's address, with the blank page a tab starts on counted as none. */
const pageUrl = (url: string | undefined) => (!url || url === "about:blank" ? "" : url);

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
  const tab: Tab = { project: p.id, view, holder, docked: null, root, console: [], net: [], netIds: new Map() };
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
  // The DevTools Protocol answers only once the page has a document: a blank one first, then the recording starts
  // before the first real page loads, so its own requests are recorded too.
  await wc.loadURL("about:blank").catch(() => undefined);
  await recordNetwork(tab);
  const changed = () => emit(stateOf(p.id, tab));
  for (const ev of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page", "page-title-updated"] as const) wc.on(ev as "did-stop-loading", changed);
  tabs.set(p.id, tab);
  return tab;
}

/** A DevTools Protocol command on the tab's page. */
const cdp = <T = unknown>(tab: Tab, method: string, params?: Record<string, unknown>) => tab.view.webContents.debugger.sendCommand(method, params) as Promise<T>;

/**
 * Attaches the DevTools Protocol to the page and records its requests (browser_network, the audit's page weight). The
 * debugger belongs to this tab only: the page can't see or reach it, and nothing else attaches to the agent's browser.
 */
async function recordNetwork(tab: Tab): Promise<void> {
  const dbg = tab.view.webContents.debugger;
  try {
    dbg.attach("1.3");
  } catch {
    return; // Already attached, or the page is gone: the other tools still work.
  }
  const byId = new Map<string, NetEntry>();
  dbg.on("message", (_e, method, raw) => {
    const m = raw as Record<string, never>;
    if (method === "Network.requestWillBeSent") {
      const r = m.request as { url: string; method: string; headers: Record<string, unknown>; postData?: string };
      // A redirect reuses the id: the hop before it ends here with its status.
      const prev = byId.get(m.requestId);
      if (prev && m.redirectResponse) prev.status = (m.redirectResponse as { status: number }).status;
      const e: NetEntry = {
        id: String(tab.net.length ? Number(tab.net.at(-1)!.id) + 1 : 1),
        method: r.method,
        url: r.url,
        type: String(m.type ?? "Other"),
        started: Number(m.timestamp) * 1000,
        requestHeaders: redactHeaders(r.headers),
        ...(r.postData ? { postData: r.postData.slice(0, BODY_CHARS) } : {}),
      };
      byId.set(m.requestId, e);
      tab.netIds.set(e.id, m.requestId);
      tab.net.push(e);
      for (const old of tab.net.length > MAX_NET_ENTRIES ? tab.net.splice(0, tab.net.length - MAX_NET_ENTRIES) : []) {
        if (byId.get(tab.netIds.get(old.id) ?? "") === old) byId.delete(tab.netIds.get(old.id)!);
        tab.netIds.delete(old.id);
      }
    } else if (method === "Network.responseReceived") {
      const e = byId.get(m.requestId);
      const r = m.response as { status: number; statusText: string; mimeType: string; headers: Record<string, unknown>; fromDiskCache?: boolean; fromServiceWorker?: boolean };
      if (e) Object.assign(e, { status: r.status, statusText: r.statusText, mime: r.mimeType, responseHeaders: redactHeaders(r.headers), fromCache: !!(r.fromDiskCache || r.fromServiceWorker) });
    } else if (method === "Network.loadingFinished") {
      const e = byId.get(m.requestId);
      if (e) Object.assign(e, { bytes: Number(m.encodedDataLength), ms: Number(m.timestamp) * 1000 - e.started });
    } else if (method === "Network.loadingFailed") {
      const e = byId.get(m.requestId);
      if (e) Object.assign(e, { failed: String(m.errorText || "failed") + (m.blockedReason ? ` (${String(m.blockedReason)})` : ""), ms: Number(m.timestamp) * 1000 - e.started });
    }
  });
  // Bodies are kept for the last requests only (browser_network with an id), up to Chromium's own buffer. Awaited, so
  // the first page's own requests are recorded too.
  await dbg.sendCommand("Network.enable", { maxTotalBufferSize: 50_000_000, maxResourceBufferSize: 5_000_000 }).catch(() => undefined);
}

/** browser_network: the log, or one request in full with its body. */
async function networkTool(tab: Tab, a: Record<string, unknown>): Promise<string> {
  if (a.id === undefined) return networkList(tab.net, { filter: typeof a.filter === "string" ? a.filter : undefined, failed: a.failed === true, limit: Number(a.limit) || undefined });
  const e = tab.net.find((x) => x.id === String(a.id));
  if (!e) throw new ToolError(`No request ${String(a.id)} in the log (it keeps the last ${MAX_NET_ENTRIES}). List them with browser_network.`);
  const cdpId = tab.netIds.get(e.id);
  const body = cdpId && e.status !== undefined && e.bytes !== undefined
    ? await cdp<{ body: string; base64Encoded: boolean }>(tab, "Network.getResponseBody", { requestId: cdpId })
        .then((r) => ({ text: r.body, base64: r.base64Encoded }))
        .catch(() => null)
    : null;
  return networkDetail(e, body);
}

/** browser_performance: a CPU profile while the page reloads (or for a few seconds), with the page's own metrics. */
async function performanceTool(tab: Tab, a: Record<string, unknown>): Promise<string> {
  const seconds = Math.min(MAX_PROFILE_SECONDS, Math.max(1, Number(a.seconds) || 5));
  await cdp(tab, "Profiler.enable");
  await cdp(tab, "Performance.enable");
  await cdp(tab, "Profiler.setSamplingInterval", { interval: 200 });
  await cdp(tab, "Profiler.start");
  let profile: CpuProfile;
  try {
    if (a.reload !== false) {
      tab.view.webContents.reload();
      await settle(200);
      await loaded(tab);
    }
    await settle(a.reload !== false ? Math.min(seconds * 1000, 3000) : seconds * 1000);
  } finally {
    profile = (await cdp<{ profile: CpuProfile }>(tab, "Profiler.stop")).profile;
  }
  const { metrics } = await cdp<{ metrics: { name: string; value: number }[] }>(tab, "Performance.getMetrics");
  const mv = (n: string) => metrics.find((m) => m.name === n)?.value ?? 0;
  const ms = (n: string) => `${(mv(n) * 1000).toFixed(0)} ms`;
  const facts = await inPage<PageFacts>(tab, AUDIT_SCRIPT).catch(() => null);
  const t = facts?.timing;
  const f = (v: number | undefined) => (v === undefined ? "?" : `${Math.round(v)} ms`);
  return [
    `Performance of ${tab.view.webContents.getURL()}${a.reload !== false ? " (reloaded while recording)" : ""}`,
    t ? `Timing: first byte ${f(t.ttfb)}, first paint ${f(t.fcp)}, largest paint ${f(t.lcp)}, DOM ready ${f(t.domContentLoaded)}, load ${f(t.load)}, layout shift ${t.cls?.toFixed(3) ?? "?"}, long tasks ${t.longTasks ?? 0} (${f(t.blocking)} blocking)` : "",
    `Main thread since the page opened: scripts ${ms("ScriptDuration")}, layout ${ms("LayoutDuration")} (${mv("LayoutCount")} layouts), style ${ms("RecalcStyleDuration")}, tasks ${ms("TaskDuration")}. DOM nodes ${mv("Nodes")}, JS heap ${(mv("JSHeapUsedSize") / 1048576).toFixed(1)} MB.`,
    profileSummary(profile),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** browser_heap: garbage collected first, then a snapshot summed by constructor, with detached DOM nodes. */
async function heapTool(tab: Tab): Promise<string> {
  const dbg = tab.view.webContents.debugger;
  await cdp(tab, "HeapProfiler.enable");
  await cdp(tab, "HeapProfiler.collectGarbage");
  const chunks: string[] = [];
  let size = 0;
  let tooBig = false;
  const onChunk = (_e: unknown, method: string, params: unknown) => {
    if (method !== "HeapProfiler.addHeapSnapshotChunk" || tooBig) return;
    const c = (params as { chunk: string }).chunk;
    size += c.length;
    if (size > MAX_HEAP_SNAPSHOT_CHARS) {
      tooBig = true;
      chunks.length = 0;
    } else chunks.push(c);
  };
  dbg.on("message", onChunk);
  try {
    await cdp(tab, "HeapProfiler.takeHeapSnapshot", { reportProgress: false, captureNumericValue: false });
  } finally {
    dbg.removeListener("message", onChunk);
    void cdp(tab, "HeapProfiler.disable").catch(() => undefined);
  }
  const usage = await cdp<{ usedSize: number; totalSize: number }>(tab, "Runtime.getHeapUsage").catch(() => null);
  const head = usage ? `JS heap after garbage collection: ${(usage.usedSize / 1048576).toFixed(1)} MB used of ${(usage.totalSize / 1048576).toFixed(1)} MB.\n` : "";
  if (tooBig) return `${head}The heap snapshot is over ${MAX_HEAP_SNAPSHOT_CHARS / 1_000_000} MB, too big to read here.`;
  return head + heapSummary(JSON.parse(chunks.join("")) as HeapSnapshot);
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
  try {
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.debugger.detach();
  } catch {
    // not attached
  }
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
  if (!tab || tab.view.webContents.isDestroyed() || !pageUrl(tab.view.webContents.getURL())) throw new ToolError("No page is open in the agent's browser. Open one with browser_open first.");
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
  // Back never leads to the blank page the tab started on.
  if (wc0(tab).navigationHistory.getEntryAtIndex(0)?.url === "about:blank") wc0(tab).navigationHistory.removeEntryAtIndex(0);
  return url;
}

const wc0 = (tab: Tab) => tab.view.webContents;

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
    case "browser_network":
      return { output: await networkTool(tab, a) };
    case "browser_performance":
      return { output: await performanceTool(tab, a) };
    case "browser_heap":
      return { output: await heapTool(tab) };
    case "browser_audit": {
      const page = await inPage<PageFacts>(tab, AUDIT_SCRIPT);
      const errors = tab.console.filter((l) => /^\[(error|load failed|page crashed)/.test(l)).slice(-50);
      // Requests of the page as it is now (since its last load), not of pages before it.
      const nav = tab.net.findLastIndex((e) => e.type === "Document" && e.url.split("#")[0] === page.url.split("#")[0]);
      return { output: auditReport(page, nav >= 0 ? tab.net.slice(nav) : tab.net, errors, auditCategories(a.categories)) };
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
      if (!rect || !pageUrl(wc.getURL())) {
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
