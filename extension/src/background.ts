/**
 * The extension's service worker (docs/product/browser-extension.md): takes tool calls from NeuralGTR (a paired
 * NeuralGTR page through bridge.ts, or the desktop app and ngtr over their loopback link) and runs them in the user's
 * browser through the Chrome DevTools Protocol (chrome.debugger).
 *
 * Every call is checked here, where it enters, whatever the caller says it is:
 * - arguments against the tool's schema (checkArgs);
 * - only tabs of the NeuralGTR tab group (tabs NeuralGTR opened, or ones the user put there);
 * - only http(s) pages, never NeuralGTR's own pages, the extension stores or sites the user blocked (policy.ts);
 * - the user's OK, in the extension's own window, before the first call on each site;
 * - nothing at all while the user has paused it (the button, or Cancel on Chrome's "is debugging this browser" bar).
 */

import { checkArgs, BROWSER_PROTOCOL, type BrowserClient, type BrowserToolName, type FromExtension, isUserBrowserTool, READING_USER_BROWSER_TOOLS, type ToExtension } from "@/lib/browser/tools";
import { LINK_PATH, LINK_PORTS, linkMac, randomNonce, sameMac, codeKey, type LinkDone, type LinkProof } from "@/lib/browser/link";

import { authHeaders, hasServerAccess, loadAccount } from "./account";
import { type Misses, noteTry, portsToTry } from "./scan";
import { parseKeys } from "./keys";
import { GLIDE_MS, type OverlayCommand, overlayExpression } from "./overlay";
import { loadPreferences, onPreferences, type Preferences, useLanguage } from "./preferences";
import { needsAsk, refusal, siteOf, type SiteAnswer, type Use } from "./policy";
import { shotClip, type Viewport } from "./shot";
import { type AXNode, findNodes, formatTree, Refs } from "@/lib/browser/snapshot";
import { translator } from "@/lib/i18n/core";

const say = translator("extension");

/**
 * The language chosen in Settings, for the worker's words and the toolbar button's title; words asked for before its
 * catalogs load are English (docs/product/i18n.md#the-browser-extension). Chrome forgets a title that was set when it
 * restarts, so it is set at each start; on "auto" it is the manifest's, in the browser's language.
 */
async function followLanguage(p: Preferences) {
  await useLanguage(p.language);
  await chrome.action.setTitle({ title: p.language === "auto" ? (chrome.runtime.getManifest().action?.default_title ?? "") : say("manifest.actionTitle") });
}
void loadPreferences().then(followLanguage);
onPreferences((now, before) => {
  if (now.language !== before.language) void followLanguage(now);
});

const VERSION = chrome.runtime.getManifest().version;
const GROUP_TITLE = "NeuralGTR";
const APPROVAL_TIMEOUT_MS = 120_000;
const IDLE_DETACH_MS = 90_000;
const MAX_OUTPUT = 30_000;

// ---------- settings (chrome.storage.local) and this browser session's state (chrome.storage.session) ----------

export interface Settings {
  /** Origins of NeuralGTR pages paired with the extension (their chats can use it). */
  apps: string[];
  /** Links to the desktop app and ngtr: id and token from pairing (`account`: the account paired it, not a code). */
  links: { id: string; token: string; name: string; account?: boolean }[];
  /**
   * Pair with a desktop app signed in to the same account, with no code. Forgetting a link the account made turns it
   * off (so it doesn't come straight back); signing in again turns it on.
   */
  accountLink: boolean;
  /** Sites always allowed. */
  allowed: string[];
  /** Sites (or *.domain) never used. */
  blocked: string[];
  /** Ask before every call, not only the first on a site. */
  askEvery: boolean;
  /** Ask before the first action on a site not allowed yet; off by default. */
  askNewSites: boolean;
  paused: boolean;
}
const DEFAULTS: Settings = { apps: [], links: [], accountLink: true, allowed: [], blocked: [], askEvery: false, askNewSites: false, paused: false };

async function settings(): Promise<Settings> {
  const got = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...got } as Settings;
}
const save = (s: Partial<Settings>) => chrome.storage.local.set(s);

/**
 * Origins the agent never controls: paired NeuralGTR pages and the server the side-panel chat signs in to, so a page
 * can't have the agent approve or steer its own calls, or act on the person's NeuralGTR account.
 */
async function ownOrigins(s: Settings): Promise<string[]> {
  const { server } = await loadAccount();
  return [...s.apps, server];
}

/**
 * NeuralGTR pages whose chats may use this browser (the bridge runs there): the server the extension is signed in to,
 * once Chrome has given it access (asked when signing in), plus pages connected before (`apps`).
 */
async function pageOrigins(s: Settings): Promise<string[]> {
  const { server } = await loadAccount();
  const origin = siteOf(server);
  const own = origin && (await chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false)) ? [origin] : [];
  return [...new Set([...own, ...s.apps])];
}

/** Sites allowed "for now" (until the browser closes), and the tab groups NeuralGTR made. */
async function session(): Promise<{ forNow: string[]; groups: number[] }> {
  const got = await chrome.storage.session.get(["forNow", "groups"]);
  return { forNow: (got.forNow as string[]) ?? [], groups: (got.groups as number[]) ?? [] };
}

// ---------- callers: paired pages (ports) and app links (WebSockets) ----------

interface Caller {
  key: string;
  client: BrowserClient;
  /** Where it comes from, for the settings page: a page's origin or the link's name. */
  from: string;
  send: (m: FromExtension) => void;
}
const callers = new Map<string, Caller>();
const CLIENTS: readonly BrowserClient[] = ["NeuralGTR chat", "NeuralGTR Code", "ngtr", "NeuralGTR for Chrome"];
const running = new Map<string, AbortController>();

function onCallerMessage(c: Caller, raw: unknown) {
  const m = raw as ToExtension;
  if (!m || typeof m !== "object") return;
  if (m.type === "hello") {
    if (m.protocol !== BROWSER_PROTOCOL) return c.send({ type: "result", id: "", ok: false, output: `This NeuralGTR speaks a different version of the extension's protocol (${m.protocol}, the extension ${BROWSER_PROTOCOL}): update both.` });
    if (CLIENTS.includes(m.client) && c.key.startsWith("link:")) c.client = m.client;
    c.send({ type: "welcome", protocol: BROWSER_PROTOCOL, version: VERSION, browser: navigator.userAgent.includes("Edg/") ? "Edge" : "Chrome" });
    void badge();
    return;
  }
  if (m.type === "cancel" && typeof m.id === "string") return running.get(`${c.key}:${m.id}`)?.abort();
  if (m.type !== "call" || typeof m.id !== "string" || !m.id) return;
  const key = `${c.key}:${m.id}`;
  const ac = new AbortController();
  running.set(key, ac);
  void badge();
  run(c, m, ac.signal)
    .then((r) => c.send({ type: "result", id: m.id, ...r }))
    .catch((e: unknown) => c.send({ type: "result", id: m.id, ok: false, output: errorText(e) }))
    .finally(() => {
      running.delete(key);
      void badge();
    });
}

// A NeuralGTR page: bridge.ts in its top frame opens a port. Only the signed-in server and pages connected before (pageOrigins).
// The extension's own side panel (pages/panel.ts) opens one too, checked to be that page of this extension.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "neuralgtr-panel") {
    if (port.sender?.id !== chrome.runtime.id || !(port.sender.url ?? "").startsWith(chrome.runtime.getURL("panel.html"))) return port.disconnect();
    const key = `panel:${randomNonce()}`;
    const c: Caller = { key, client: "NeuralGTR for Chrome", from: say("background.sidePanel"), send: (m) => port.postMessage(m) };
    callers.set(key, c);
    port.onMessage.addListener((m) => onCallerMessage(c, m));
    port.onDisconnect.addListener(() => {
      // Closing the panel stops what it started.
      for (const [k, ac] of running) if (k.startsWith(`${key}:`)) ac.abort();
      callers.delete(key);
      void badge();
    });
    void badge();
    return;
  }
  if (port.name !== "neuralgtr-page") return port.disconnect();
  void (async () => {
    const origin = port.sender?.origin ?? "";
    const pages = await pageOrigins(await settings());
    if (port.sender?.frameId !== 0 || !port.sender.tab || !pages.includes(origin)) return port.disconnect();
    const key = `page:${port.sender.tab.id}:${randomNonce()}`;
    const c: Caller = { key, client: "NeuralGTR chat", from: origin, send: (m) => port.postMessage(m) };
    callers.set(key, c);
    port.onMessage.addListener((m) => onCallerMessage(c, m));
    port.onDisconnect.addListener(() => {
      callers.delete(key);
      void badge();
    });
    // The page keeps the service worker awake while it is open (bridge.ts pings).
    void badge();
  })();
});

/**
 * The account's browser-link key (web/src/app/api/browser-link) while signed in and pairing through the account is on,
 * or null. Kept in memory for the session it came with; asked for only when an app is listening.
 */
let accountKeyCache: { token: string; key: string } | null = null;
async function accountKey(): Promise<string | null> {
  const a = await loadAccount();
  if (!a.token || !(await settings()).accountLink || !(await hasServerAccess(a.server))) return null;
  if (accountKeyCache?.token === a.token) return accountKeyCache.key;
  try {
    const res = await fetch(`${a.server}/api/browser-link`, { headers: authHeaders(a), credentials: "omit", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { key?: unknown };
    if (typeof body.key !== "string" || body.key.length < 32) return null;
    accountKeyCache = { token: a.token, key: body.key };
    return body.key;
  } catch {
    return null;
  }
}

/** Open sockets by port, and a pairing in progress. */
const sockets = new Map<number, WebSocket>();

/**
 * Connects to an app on one loopback port and proves the link (link.ts). `pair` is a code the user typed: the result
 * says whether it worked. Without it, the extension's saved links are offered and the app picks the one it knows.
 */
function connect(port: number, pair?: string): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (err: string | null) => {
      if (!done) {
        done = true;
        resolve(err);
      }
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(`ws://127.0.0.1:${port}${LINK_PATH}`);
    } catch {
      return finish(say("background.couldnTConnect"));
    }
    const nonce = randomNonce();
    let stage: "hi" | "proof" | "open" = "hi";
    let secret = "";
    let linkId = "";
    let key: string | null = null;
    let viaAccount = false;
    let opened = false;
    let ping: ReturnType<typeof setInterval> | undefined;
    const timer = setTimeout(() => {
      finish(say("background.theAppDidnTAnswer"));
      ws.close();
    }, 8000);
    ws.onopen = async () => {
      opened = true;
      const { links } = await settings();
      key = pair ? null : await accountKey();
      if (!pair && !links.length && !key) return ws.close();
      ws.send(JSON.stringify(pair ? { type: "hi", nonce, pair: true } : { type: "hi", nonce, ids: links.map((l) => l.id), ...(key ? { account: true } : {}) }));
    };
    ws.onmessage = async (ev) => {
      let m: (LinkProof | LinkDone | ToExtension) & { type: string };
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return ws.close();
      }
      if (stage === "hi") {
        if (m.type !== "proof" || typeof m.nonce !== "string" || typeof m.mac !== "string") {
          finish(m.type === "no" ? (m as { reason: string }).reason : say("background.thatIsnTANeuralgtr"));
          return ws.close();
        }
        const { links } = await settings();
        if (pair) secret = codeKey(pair);
        else if ((m as LinkProof).account === true) {
          // The app took the account's key: it is signed in, and its proof below says whether to the same account.
          if (!key) return ws.close();
          secret = key;
          viaAccount = true;
        } else {
          const l = links.find((x) => x.id === m.id);
          if (!l) return ws.close();
          secret = l.token;
          linkId = l.id;
        }
        // The app proves it holds the secret before the extension says anything that depends on it.
        if (!sameMac(m.mac, await linkMac(secret, "app", nonce, m.nonce))) {
          finish(pair ? say("background.thatCodeDoesnTMatch") : viaAccount ? say("background.thatAppIsSignedIn") : say("background.theAppOnThatPort"));
          return ws.close();
        }
        ws.send(JSON.stringify({ type: "proof", mac: await linkMac(secret, "ext", nonce, m.nonce) }));
        stage = "proof";
        return;
      }
      if (stage === "proof") {
        if (m.type === "paired" && (pair || viaAccount) && typeof m.token === "string" && typeof m.id === "string") {
          const s = await settings();
          await save({ links: [...s.links.filter((l) => l.id !== m.id), { id: m.id, token: m.token, name: String(m.name || "NeuralGTR"), ...(viaAccount ? { account: true } : {}) }] });
          linkId = m.id;
        } else if (m.type !== "ready" || pair || viaAccount) {
          finish(m.type === "no" ? m.reason : say("background.theAppRefusedTheLink"));
          return ws.close();
        }
        stage = "open";
        clearTimeout(timer);
        sockets.set(port, ws);
        const name = String((m as { name?: string }).name || "NeuralGTR");
        const c: Caller = { key: `link:${port}`, client: name.startsWith("ngtr") ? "ngtr" : "NeuralGTR Code", from: name, send: (x) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(x)) };
        callers.set(c.key, c);
        // A message at least every 30 s keeps the service worker (and so the socket) alive.
        ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 20_000);
        void badge();
        void linkId;
        return finish(null);
      }
      if ((m.type as string) === "ping") return;
      const c = callers.get(`link:${port}`);
      if (c) onCallerMessage(c, m);
    };
    ws.onclose = () => {
      clearTimeout(timer);
      if (ping) clearInterval(ping);
      if (sockets.get(port) === ws) sockets.delete(port);
      callers.delete(`link:${port}`);
      finish(opened ? say("background.theAppClosedTheLink") : notListening());
      void badge();
    };
    ws.onerror = () => undefined;
  });
}

/** What connect() says when nothing listens on the port (the app isn't running). */
const notListening = () => say("background.couldnTConnectIsThe");
const misses: Misses = new Map();

/**
 * Looks for the apps it can link to (scan.ts: only ports that can answer, backing off on ones that keep refusing),
 * every 30 s while it has links or is signed in, and at start. `fresh` forgets the back-off (signing in, Chrome starting).
 */
async function scan(fresh = false) {
  if (fresh) misses.clear();
  const { links, paused, accountLink } = await settings();
  const account = accountLink && !!(await loadAccount()).token;
  if (paused) return;
  const ports = portsToTry({ links, account, open: new Set(sockets.keys()), misses, now: Date.now() });
  await Promise.all(ports.map(async (p) => noteTry(misses, p, (await connect(p)) !== notListening(), Date.now())));
}
chrome.alarms.create("scan", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => a.name === "scan" && void scan());
chrome.runtime.onStartup.addListener(() => void scan(true));
chrome.runtime.onInstalled.addListener(() => void scan(true));

// ---------- the tab group ----------

async function ourGroups(): Promise<Set<number>> {
  const { groups } = await session();
  const live = new Set<number>();
  for (const g of groups) {
    try {
      await chrome.tabGroups.get(g);
      live.add(g);
    } catch {
      /* closed */
    }
  }
  // A group the user made and titled NeuralGTR counts too.
  for (const g of await chrome.tabGroups.query({ title: GROUP_TITLE })) live.add(g.id);
  return live;
}

async function ourTabs(): Promise<chrome.tabs.Tab[]> {
  const groups = await ourGroups();
  return (await chrome.tabs.query({})).filter((t) => t.id !== undefined && groups.has(t.groupId));
}

/** Puts a tab in the NeuralGTR group of its window, making the group if there is none. */
async function addToGroup(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  const groups = await ourGroups();
  const inWindow = (await chrome.tabGroups.query({ windowId: tab.windowId })).find((g) => groups.has(g.id));
  if (inWindow) {
    await chrome.tabs.group({ tabIds: tabId, groupId: inWindow.id });
    return;
  }
  const groupId = await chrome.tabs.group({ tabIds: tabId, createProperties: { windowId: tab.windowId } });
  await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: "blue" });
  const s = await session();
  await chrome.storage.session.set({ groups: [...s.groups, groupId] });
}

async function tabFor(id: unknown): Promise<chrome.tabs.Tab> {
  const tabs = await ourTabs();
  const t = tabs.find((x) => x.id === id);
  if (!t) throw new Error(tabs.length ? `Tab ${String(id)} isn't one you can use. Your tabs: ${tabs.map((x) => `${x.id} (${x.title})`).join(", ")}.` : "You have no tabs yet: open one with user_browser_tabs (action open, with a url).");
  return t;
}

// ---------- the user's OK, per site ----------

interface Ask {
  id: string;
  site: string;
  client: BrowserClient;
  what: string;
  resolve: (a: SiteAnswer) => void;
  windowId?: number;
}
const asks = new Map<string, Ask>();
/** One question per site at a time: calls on a site that is being asked about wait for the same answer. */
const asking = new Map<string, Promise<SiteAnswer>>();

async function approve(url: string, client: BrowserClient, what: string, use: Use): Promise<void> {
  const s = await settings();
  const looking = use === "look";
  const why = refusal(url, { apps: await ownOrigins(s), blocked: s.blocked, use });
  if (why) throw new Error(why);
  const site = siteOf(url)!;
  const { forNow } = await session();
  if (!needsAsk(site, { allowed: [...s.allowed, ...(s.askEvery ? [] : forNow)], askEvery: s.askEvery, askNewSites: s.askNewSites, looking })) return;
  let p = s.askEvery ? undefined : asking.get(site);
  if (!p) {
    p = new Promise<SiteAnswer>((resolve) => {
      const id = randomNonce();
      const ask: Ask = { id, site, client, what, resolve };
      asks.set(id, ask);
      const timeout = setTimeout(() => answer(id, "deny"), APPROVAL_TIMEOUT_MS);
      ask.resolve = (a) => {
        clearTimeout(timeout);
        resolve(a);
      };
      void chrome.windows.create({ url: chrome.runtime.getURL(`approve.html#${id}`), type: "popup", width: 440, height: 400, focused: true }).then((w) => {
        ask.windowId = w?.id;
      });
    });
    if (!s.askEvery) asking.set(site, p);
    void p.finally(() => asking.delete(site));
  }
  const a = await p;
  if (a === "deny") throw new Error(`The user said no to using ${new URL(site).host}. Don't try it another way; ask them what to do instead.`);
}

function answer(id: string, a: SiteAnswer) {
  const ask = asks.get(id);
  if (!ask) return;
  asks.delete(id);
  void (async () => {
    if (a === "always") {
      const s = await settings();
      if (!s.allowed.includes(ask.site)) await save({ allowed: [...s.allowed, ask.site] });
    } else if (a === "once") {
      const { forNow } = await session();
      if (!forNow.includes(ask.site)) await chrome.storage.session.set({ forNow: [...forNow, ask.site] });
    }
    ask.resolve(a);
    if (ask.windowId !== undefined) chrome.windows.remove(ask.windowId).catch(() => undefined);
  })();
}

// Closing the approval window is a no.
chrome.windows.onRemoved.addListener((wid) => {
  for (const a of asks.values()) if (a.windowId === wid) answer(a.id, "deny");
});

// ---------- the debugger, per tab ----------

interface TabState {
  refs: Refs;
  console: string[];
  network: Map<string, { method: string; url: string; type: string; status?: number; failed?: string }>;
  dialogs: string[];
  idle?: ReturnType<typeof setTimeout>;
}
const attached = new Map<number, TabState>();

async function cdp<T = Record<string, unknown>>(tabId: number, method: string, params?: Record<string, unknown>): Promise<T> {
  return (await chrome.debugger.sendCommand({ tabId }, method, params)) as T;
}

async function attach(tabId: number): Promise<TabState> {
  let st = attached.get(tabId);
  if (!st) {
    try {
      await chrome.debugger.attach({ tabId }, "1.3");
    } catch (e) {
      const msg = errorText(e);
      if (/already attached/i.test(msg)) throw new Error("Another debugger (DevTools, or another extension) is attached to that tab. Ask the user to close it, or open a new tab.", { cause: e });
      throw new Error(`Couldn't control that tab: ${msg}`, { cause: e });
    }
    st = { refs: new Refs(), console: [], network: new Map(), dialogs: [] };
    attached.set(tabId, st);
    await Promise.all(["Page.enable", "Runtime.enable", "Network.enable", "Log.enable", "DOM.enable", "Accessibility.enable"].map((m) => cdp(tabId, m).catch(() => undefined)));
  }
  if (st.idle) clearTimeout(st.idle);
  // Let go of an idle tab, so Chrome's "is debugging this browser" bar goes away when NeuralGTR is done.
  st.idle = setTimeout(() => void chrome.debugger.detach({ tabId }).catch(() => undefined).finally(() => attached.delete(tabId)), IDLE_DETACH_MS);
  return st;
}

// ---------- what the user sees while NeuralGTR works in a tab (overlay.ts) ----------

/** Never fails a step: the overlay is only a picture. A page that throws in it is logged, so a missing glow can be traced. */
async function overlay(tabId: number, cmd: OverlayCommand): Promise<void> {
  try {
    const r = await cdp<{ exceptionDetails?: { exception?: { description?: string }; text?: string } }>(tabId, "Runtime.evaluate", { expression: overlayExpression(cmd) });
    if (r.exceptionDetails) console.warn("NeuralGTR overlay:", r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  } catch {
    // The tab closed or moved on mid-step.
  }
}
/** The glow fades this long after the last step on a tab, so a run of steps keeps it on. */
const GLOW_LINGER_MS = 3000;
const glowTimers = new Map<number, ReturnType<typeof setTimeout>>();
function glowOn(tabId: number) {
  clearTimeout(glowTimers.get(tabId));
  glowTimers.delete(tabId);
  return overlay(tabId, { type: "show" });
}
function glowLater(tabId: number) {
  clearTimeout(glowTimers.get(tabId));
  glowTimers.set(tabId, setTimeout(() => {
    glowTimers.delete(tabId);
    if (attached.has(tabId)) void overlay(tabId, { type: "remove" });
  }, GLOW_LINGER_MS));
}
/** NeuralGTR's cursor glides to (x, y), and the step waits for it, so the user sees where it acts. */
async function pointAt(tabId: number, x: number, y: number, click: boolean, signal: AbortSignal) {
  await overlay(tabId, { type: "move", x, y, click });
  await sleep(GLIDE_MS, signal);
}

chrome.debugger.onDetach.addListener((src, reason) => {
  if (src.tabId !== undefined) attached.delete(src.tabId);
  // Cancel on Chrome's bar is the user stopping NeuralGTR: pause until they turn it back on.
  if (reason === "canceled_by_user") void save({ paused: true }).then(stopAll);
});

const line = (s: string, n = 500) => (s.length > n ? `${s.slice(0, n)}…` : s);

chrome.debugger.onEvent.addListener((src, method, p) => {
  const st = src.tabId !== undefined ? attached.get(src.tabId) : undefined;
  if (!st) return;
  const params = (p ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const log = (s: string) => {
    st.console.push(s);
    if (st.console.length > 300) st.console.shift();
  };
  switch (method) {
    case "Runtime.consoleAPICalled":
      log(`[${params.type}] ${line((params.args ?? []).map((a: { value?: unknown; description?: string }) => (a.value !== undefined ? String(a.value) : (a.description ?? ""))).join(" "))}`);
      break;
    case "Runtime.exceptionThrown":
      log(`[error] ${line(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? "Uncaught error")}`);
      break;
    case "Log.entryAdded":
      log(`[${params.entry?.level}] ${line(params.entry?.text ?? "")}${params.entry?.url ? ` (${params.entry.url})` : ""}`);
      break;
    case "Network.requestWillBeSent":
      st.network.set(params.requestId, { method: params.request?.method, url: params.request?.url, type: params.type ?? "" });
      if (st.network.size > 500) st.network.delete(st.network.keys().next().value!);
      break;
    case "Network.responseReceived": {
      const r = st.network.get(params.requestId);
      if (r) r.status = params.response?.status;
      break;
    }
    case "Network.loadingFailed": {
      const r = st.network.get(params.requestId);
      if (r) r.failed = params.errorText ?? "failed";
      break;
    }
    case "Page.frameNavigated":
      if (!params.frame?.parentId) {
        st.refs.clear();
        st.console.length = 0;
        st.network.clear();
      }
      break;
    case "Page.javascriptDialogOpening": {
      // Nothing waits on the user: alerts are closed, confirms and prompts answered "cancel", leaving a page accepted.
      const accept = params.type === "alert" || params.type === "beforeunload";
      st.dialogs.push(`The page showed a ${params.type} dialog${params.message ? `: “${line(params.message, 300)}”` : ""} (${accept ? "closed" : "answered Cancel"}).`);
      void cdp(src.tabId!, "Page.handleJavaScriptDialog", { accept }).catch(() => undefined);
      break;
    }
  }
});

chrome.tabs.onRemoved.addListener((id) => attached.delete(id));

// ---------- the tools ----------

type Result = { ok: boolean; output: string; image?: string };
const ok = (output: string, image?: string): Result => ({ ok: true, output: output.length > MAX_OUTPUT ? `${output.slice(0, MAX_OUTPUT)}\n… (cut)` : output, image });

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("Stopped."));
    });
  });

async function evaluate(tabId: number, expression: string): Promise<unknown> {
  const r = await cdp<{ result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } }>(tabId, "Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function waitLoad(tabId: number, signal: AbortSignal, ms = 15_000) {
  const end = Date.now() + ms;
  await sleep(150, signal);
  while (Date.now() < end) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === "complete") return;
    await sleep(200, signal);
  }
}

async function where(tabId: number) {
  const t = await chrome.tabs.get(tabId);
  return `Tab ${tabId}: ${t.title || "(no title)"} · ${t.url}`;
}

/** The element a ref names, as a remote object id (a stale ref says how to get a fresh one). */
async function resolveRef(tabId: number, st: TabState, ref: unknown): Promise<{ backendNodeId: number; objectId: string }> {
  const backendNodeId = typeof ref === "string" ? st.refs.node(ref) : undefined;
  if (backendNodeId === undefined) throw new Error(`There's no element ${String(ref)}: take a new user_browser_snapshot and use a ref from it.`);
  try {
    const r = await cdp<{ object: { objectId: string } }>(tabId, "DOM.resolveNode", { backendNodeId });
    return { backendNodeId, objectId: r.object.objectId };
  } catch {
    throw new Error(`${String(ref)} is no longer on the page (it changed): take a new user_browser_snapshot.`);
  }
}

async function centre(tabId: number, backendNodeId: number): Promise<{ x: number; y: number }> {
  await cdp(tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => undefined);
  const { model } = await cdp<{ model: { content: number[] } }>(tabId, "DOM.getBoxModel", { backendNodeId });
  const q = model.content;
  return { x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 };
}

async function callOn(tabId: number, objectId: string, fn: string, args: unknown[] = []): Promise<unknown> {
  const r = await cdp<{ result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } }>(tabId, "Runtime.callFunctionOn", {
    objectId,
    functionDeclaration: fn,
    arguments: args.map((value) => ({ value })),
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function pressKeys(tabId: number, spec: string) {
  for (const k of parseKeys(spec)) {
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, modifiers: k.modifiers };
    await cdp(tabId, "Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, text: k.text, unmodifiedText: k.text });
    await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }
}

/** What an action changed, said after it: a new address, dialogs. */
async function after(tabId: number, st: TabState, before: string, signal: AbortSignal): Promise<string> {
  await sleep(350, signal);
  const t = await chrome.tabs.get(tabId);
  if (t.status === "loading") await waitLoad(tabId, signal, 10_000);
  const now = (await chrome.tabs.get(tabId)).url ?? "";
  const notes: string[] = [];
  if (now !== before) notes.push(`The page went to ${now}. Take a new user_browser_snapshot to see it.`);
  notes.push(...st.dialogs.splice(0));
  return notes.join("\n");
}

const READABLE = `(() => {
  const root = document.querySelector("main, article, [role=main]") || document.body;
  if (!root) return "";
  const clone = root.cloneNode(true);
  clone.querySelectorAll("script, style, noscript, svg, nav, footer, [aria-hidden=true]").forEach((e) => e.remove());
  const div = document.createElement("div");
  div.style.cssText = "position:fixed;left:-99999px;top:0;width:1000px";
  div.appendChild(clone);
  document.body.appendChild(div);
  const text = div.innerText;
  div.remove();
  return text.replace(/\\n{3,}/g, "\\n\\n").trim();
})()`;

async function tool(name: BrowserToolName, a: Record<string, any>, c: Caller, signal: AbortSignal): Promise<Result> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const what = describe(name, a);
  if (name === "user_browser_tabs") {
    const action = a.action ?? "list";
    if (action === "open") {
      if (!a.url) throw new Error("user_browser_tabs open needs a url.");
      await approve(a.url, c.client, what, "open");
      const tab = await chrome.tabs.create({ url: a.url, active: true });
      await addToGroup(tab.id!);
      await waitLoad(tab.id!, signal);
      return ok(`Opened. ${await where(tab.id!)}\nNext: user_browser_snapshot with tab ${tab.id}.`);
    }
    if (action === "list") {
      const tabs = await ourTabs();
      if (!tabs.length) return ok("You have no tabs yet. Open one with user_browser_tabs (action open, with a url). The user can also put a tab of theirs in the NeuralGTR group (the side panel's chat shares the tab it is beside).");
      return ok(tabs.map((t) => `- tab ${t.id}${t.active ? " (showing)" : ""}: ${t.title || "(no title)"} · ${t.url}`).join("\n"));
    }
    const t = await tabFor(a.tab);
    if (action === "focus") {
      await chrome.tabs.update(t.id!, { active: true });
      await chrome.windows.update(t.windowId, { focused: true });
      return ok(`Showing ${await where(t.id!)}`);
    }
    await chrome.tabs.remove(t.id!);
    return ok(`Closed tab ${t.id}.`);
  }

  const t = await tabFor(a.tab);
  const tabId = t.id!;
  const url = t.url ?? "";
  // The page as it is now, checked on every call: it may have moved to a page NeuralGTR doesn't use.
  if (name === "user_browser_navigate" && a.url) await approve(a.url, c.client, what, "open");
  else await approve(url, c.client, what, READING_USER_BROWSER_TOOLS.includes(name) ? "look" : "act");
  const st = await attach(tabId);
  await glowOn(tabId);
  try {
    return await act(name, a, tabId, url, st, signal);
  } finally {
    // Shown again after the step, since a step that moved to another page took the overlay with the old one.
    await overlay(tabId, { type: "show" });
    glowLater(tabId);
  }
}

async function act(name: BrowserToolName, a: Record<string, any>, tabId: number, url: string, st: TabState, signal: AbortSignal): Promise<Result> { // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (name) {
    case "user_browser_navigate": {
      if (a.url) {
        const r = await cdp<{ errorText?: string }>(tabId, "Page.navigate", { url: a.url });
        if (r.errorText) throw new Error(`Couldn't open ${a.url}: ${r.errorText}`);
      } else if (a.action === "forward") await chrome.tabs.goForward(tabId);
      else if (a.action === "reload") await chrome.tabs.reload(tabId);
      else await chrome.tabs.goBack(tabId);
      await waitLoad(tabId, signal);
      return ok(`Now at ${await where(tabId)}${st.dialogs.length ? `\n${st.dialogs.splice(0).join("\n")}` : ""}`);
    }
    case "user_browser_snapshot":
    case "user_browser_find": {
      const { nodes } = await cdp<{ nodes: AXNode[] }>(tabId, "Accessibility.getFullAXTree");
      const now = await chrome.tabs.get(tabId);
      if (name === "user_browser_find") return ok(findNodes(nodes, st.refs, String(a.query)));
      return ok(formatTree(nodes, st.refs, { title: now.title ?? "", url: now.url ?? "" }, { interactive: !!a.interactive }));
    }
    case "user_browser_read":
      return ok(`${await where(tabId)}\n\n${String((await evaluate(tabId, READABLE)) ?? "") || "(The page has no text.)"}`);
    case "user_browser_screenshot": {
      // The model sees the page itself, without NeuralGTR's glow and cursor.
      const view = (await evaluate(tabId, "({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })")) as Viewport;
      const { clip, factor } = shotClip(view);
      await overlay(tabId, { type: "hide-for-shot" });
      const { data } = await cdp<{ data: string }>(tabId, "Page.captureScreenshot", { format: "jpeg", quality: 70, optimizeForSpeed: true, clip }).finally(() => overlay(tabId, { type: "unhide" }));
      const scaled = factor === 1 ? "" : ` Scaled down: multiply a point in it by ${factor.toFixed(2)} to get page coordinates for user_browser_click.`;
      return ok(`Screenshot of ${await where(tabId)}.${scaled}`, `data:image/jpeg;base64,${data}`);
    }
    case "user_browser_click": {
      let x = a.x as number | undefined;
      let y = a.y as number | undefined;
      let target = `${x}, ${y}`;
      if (a.ref !== undefined) {
        const el = await resolveRef(tabId, st, a.ref);
        target = String(a.ref);
        try {
          ({ x, y } = await centre(tabId, el.backendNodeId));
        } catch {
          // No box (hidden, zero-size): click it from script instead.
          await callOn(tabId, el.objectId, "function () { this.click(); }");
          const notes = await after(tabId, st, url, signal);
          return ok(`Clicked ${target} (it has no visible box, so it was clicked from script).${notes ? `\n${notes}` : ""}`);
        }
      }
      if (x === undefined || y === undefined) throw new Error("user_browser_click needs a ref, or x and y.");
      const button = a.right ? "right" : "left";
      const clickCount = a.double ? 2 : 1;
      await pointAt(tabId, x, y, true, signal);
      await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await cdp(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount });
      await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount });
      const notes = await after(tabId, st, url, signal);
      return ok(`Clicked ${target}.${notes ? `\n${notes}` : ""}`);
    }
    case "user_browser_type": {
      const el = await resolveRef(tabId, st, a.ref);
      const box = await centre(tabId, el.backendNodeId).catch(() => null);
      if (box) await pointAt(tabId, box.x, box.y, true, signal);
      await cdp(tabId, "DOM.focus", { backendNodeId: el.backendNodeId }).catch(() => callOn(tabId, el.objectId, "function () { this.focus(); }"));
      if (a.clear !== false)
        await callOn(tabId, el.objectId, "function () { if (typeof this.select === 'function') this.select(); else if (this.isContentEditable) { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } }");
      await cdp(tabId, "Input.insertText", { text: String(a.text) });
      if (a.submit) await pressKeys(tabId, "Enter");
      // What the field says now, so the model sees what landed (never a password field's value).
      const value = await callOn(tabId, el.objectId, "function () { return this.type === 'password' ? null : 'value' in this ? String(this.value) : this.innerText; }").catch(() => null);
      const notes = await after(tabId, st, url, signal);
      return ok(`Typed into ${a.ref}${typeof value === "string" ? `; it now says “${line(value, 200)}”` : ""}.${notes ? `\n${notes}` : ""}`);
    }
    case "user_browser_select": {
      const el = await resolveRef(tabId, st, a.ref);
      const box = await centre(tabId, el.backendNodeId).catch(() => null);
      if (box) await pointAt(tabId, box.x, box.y, true, signal);
      const out = await callOn(
        tabId,
        el.objectId,
        `function (want) {
          const fire = () => { this.dispatchEvent(new Event("input", { bubbles: true })); this.dispatchEvent(new Event("change", { bubbles: true })); };
          if (this instanceof HTMLSelectElement) {
            const w = want.trim().toLowerCase();
            const o = [...this.options].find((o) => o.value === want) || [...this.options].find((o) => o.text.trim().toLowerCase() === w) || [...this.options].find((o) => o.text.toLowerCase().includes(w));
            if (!o) return "No option " + JSON.stringify(want) + ". Options: " + [...this.options].map((o) => o.text.trim()).join(", ");
            this.value = o.value; fire(); return "Chose " + JSON.stringify(o.text.trim());
          }
          if (this.type === "checkbox" || this.type === "radio" || this.getAttribute("role") === "checkbox" || this.getAttribute("role") === "switch") {
            const on = !/^(false|off|no|0|unchecked)$/i.test(want.trim());
            const now = "checked" in this ? this.checked : this.getAttribute("aria-checked") === "true";
            if (now !== on) this.click();
            return (on ? "Ticked" : "Unticked") + " it";
          }
          return "That element isn't a select, checkbox or radio: use user_browser_click on the option instead.";
        }`,
        [String(a.value)],
      );
      const notes = await after(tabId, st, url, signal);
      return ok(`${String(out)}.${notes ? `\n${notes}` : ""}`);
    }
    case "user_browser_press": {
      await pressKeys(tabId, String(a.keys));
      const notes = await after(tabId, st, url, signal);
      return ok(`Pressed ${a.keys}.${notes ? `\n${notes}` : ""}`);
    }
    case "user_browser_scroll": {
      if (a.ref !== undefined) {
        const el = await resolveRef(tabId, st, a.ref);
        await cdp(tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId: el.backendNodeId });
        return ok(`Scrolled ${a.ref} into view.`);
      }
      const n = Math.max(1, Math.min(20, Number(a.amount ?? 1)));
      const d = a.direction ?? "down";
      const [dx, dy] = d === "up" ? [0, -1] : d === "left" ? [-1, 0] : d === "right" ? [1, 0] : [0, 1];
      const pos = await evaluate(tabId, `(() => { scrollBy(${dx} * innerWidth * 0.9 * ${n}, ${dy} * innerHeight * 0.9 * ${n}); return [Math.round(scrollY), Math.max(0, document.documentElement.scrollHeight - innerHeight)]; })()`);
      const [y, max] = pos as [number, number];
      return ok(`Scrolled ${d}. Now at ${y} of ${max} pixels${y >= max ? " (the bottom)" : y <= 0 ? " (the top)" : ""}.`);
    }
    case "user_browser_hover": {
      const el = await resolveRef(tabId, st, a.ref);
      const { x, y } = await centre(tabId, el.backendNodeId);
      await pointAt(tabId, x, y, false, signal);
      await cdp(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await sleep(300, signal);
      return ok(`Pointing at ${a.ref}.`);
    }
    case "user_browser_wait": {
      if (a.ms !== undefined) {
        await sleep(Math.max(0, Math.min(30_000, Number(a.ms))), signal);
        return ok(`Waited ${a.ms} ms.`);
      }
      const limit = Math.max(500, Math.min(30_000, Number(a.timeout ?? 10_000)));
      const check = a.text
        ? `document.body?.innerText.includes(${JSON.stringify(String(a.text))})`
        : a.gone
          ? `!document.body?.innerText.includes(${JSON.stringify(String(a.gone))})`
          : a.selector
            ? `!!document.querySelector(${JSON.stringify(String(a.selector))})`
            : `document.readyState === "complete"`;
      const end = Date.now() + limit;
      while (Date.now() < end) {
        if (await evaluate(tabId, check).catch(() => false)) return ok("It happened.");
        await sleep(250, signal);
      }
      return { ok: false, output: `It didn't happen within ${limit} ms. Take a user_browser_snapshot to see the page as it is.` };
    }
    case "user_browser_eval": {
      const script = String(a.script);
      const run = async (expr: string) => {
        const r = await cdp<{ result: { value?: unknown; type: string; description?: string }; exceptionDetails?: { exception?: { description?: string; className?: string }; text: string } }>(tabId, "Runtime.evaluate", {
          expression: expr,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
          replMode: true,
        });
        return r;
      };
      // An expression first; statements (with return) if that doesn't parse.
      let r = await run(`(async () => (\n${script}\n))()`);
      if (r.exceptionDetails?.exception?.className === "SyntaxError") r = await run(`(async () => {\n${script}\n})()`);
      if (r.exceptionDetails) return { ok: false, output: `The script threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}` };
      const v = r.result.value;
      return ok(v === undefined ? (r.result.description ?? "undefined") : JSON.stringify(v, null, 2) ?? String(v));
    }
    case "user_browser_console": {
      const lines = a.errors ? st.console.filter((l) => /^\[(error|warning|warn|assert)\]/.test(l)) : st.console;
      return ok(lines.length ? lines.slice(-150).join("\n") : "Nothing in the console since NeuralGTR started watching this tab (it starts at the first call on the tab or the last navigation).");
    }
    case "user_browser_network": {
      let rows = [...st.network.values()];
      if (a.filter) rows = rows.filter((r) => r.url?.includes(String(a.filter)));
      if (a.failed) rows = rows.filter((r) => r.failed || (r.status ?? 0) >= 400);
      return ok(rows.length ? rows.slice(-150).map((r) => `${r.method} ${r.failed ? `failed (${r.failed})` : (r.status ?? "…")} ${r.type} ${line(r.url ?? "", 300)}`).join("\n") : "No requests match (since NeuralGTR started watching this tab).");
    }
  }
  throw new Error(`Unknown tool ${name}.`);
}

/** One line for the approval window: "Click e12 on github.com". */
function describe(name: string, a: Record<string, unknown>): string {
  const verb: Record<string, string> = {
    user_browser_tabs: a.action === "open" ? say("background.open", { value: String(a.url) }) : say("background.useItsTabs"),
    user_browser_navigate: a.url ? say("background.goTo", { value: String(a.url) }) : `Go ${String(a.action ?? "back")}`,
    user_browser_snapshot: say("background.readThePage"),
    user_browser_find: say("background.findOnThePage", { value: String(a.query) }),
    user_browser_read: say("background.readThePageSText"),
    user_browser_screenshot: say("background.takeAScreenshot"),
    user_browser_click: say("background.click", { value: String(a.ref ?? "a point") }),
    user_browser_type: say("background.typeInto", { value: String(a.ref) }),
    user_browser_select: say("background.choose", { value: String(a.value) }),
    user_browser_press: say("background.press", { value: String(a.keys) }),
    user_browser_scroll: "Scroll",
    user_browser_hover: say("background.pointAt", { value: String(a.ref) }),
    user_browser_wait: say("background.waitForThePage"),
    user_browser_eval: say("background.runAScriptInThe"),
    user_browser_console: say("background.readTheConsole"),
    user_browser_network: say("background.readTheNetworkLog"),
  };
  return verb[name] ?? name;
}

async function run(c: Caller, m: Extract<ToExtension, { type: "call" }>, signal: AbortSignal): Promise<Result> {
  const s = await settings();
  if (s.paused) return { ok: false, output: "The user has paused NeuralGTR in the browser extension. Tell them; they can turn it back on in the side panel (More → Resume NeuralGTR) or in the extension's settings." };
  if (!isUserBrowserTool(m.tool)) return { ok: false, output: `Unknown tool ${String(m.tool)}.` };
  const bad = checkArgs(m.tool, m.args);
  if (bad) return { ok: false, output: bad };
  // A linked app says which of its parts asks (a desktop chat or Code); a page is always a chat, the panel itself.
  const who = c.key.startsWith("link:") && CLIENTS.includes(m.client) ? { ...c, client: m.client } : c;
  return tool(m.tool, m.args, who, signal);
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e);
}

/** Pausing stops what runs and lets go of every tab. */
async function stopAll() {
  for (const ac of running.values()) ac.abort();
  for (const a of [...asks.keys()]) answer(a, "deny");
  for (const tabId of [...attached.keys()]) {
    clearTimeout(glowTimers.get(tabId));
    await overlay(tabId, { type: "remove" });
    await chrome.debugger.detach({ tabId }).catch(() => undefined);
  }
  glowTimers.clear();
  attached.clear();
  await badge();
}

async function badge() {
  const { paused } = await settings();
  const busy = running.size > 0;
  await chrome.action.setBadgeBackgroundColor({ color: paused ? "#8a8a8a" : busy ? "#2f6bff" : "#1f9d55" });
  await chrome.action.setBadgeText({ text: paused ? "off" : busy ? "•••" : callers.size ? "on" : "" });
}

// ---------- the extension's own pages (side panel, settings, approval window) ----------

export type PageRequest =
  | { type: "status" }
  | { type: "ask-details"; id: string }
  | { type: "ask-answer"; id: string; answer: SiteAnswer }
  | { type: "pause"; paused: boolean }
  | { type: "share-tab"; tabId: number }
  /** Why NeuralGTR couldn't read the tab beside the side panel, or null: asked as the panel shows it. */
  | { type: "tab-check"; url: string }
  | { type: "pair-app"; code: string }
  | { type: "forget-link"; id: string }
  /** Whether a desktop app on the same account links by itself. */
  | { type: "account-link"; on: boolean }
  | { type: "forget-app"; origin: string }
  | { type: "forget-site"; site: string }
  | { type: "block"; entry: string; on: boolean }
  | { type: "ask-every"; on: boolean }
  | { type: "ask-new-sites"; on: boolean };

chrome.runtime.onMessage.addListener((raw, sender, reply) => {
  // Only the extension's own pages: content scripts and other extensions can't send these.
  const from = sender.url ?? "";
  if (sender.id !== chrome.runtime.id || !from.startsWith(chrome.runtime.getURL(""))) return false;
  const m = raw as PageRequest;
  void (async () => {
    const s = await settings();
    switch (m.type) {
      case "status":
        return reply({
          version: VERSION,
          ownOrigins: await ownOrigins(s),
          paused: s.paused,
          askEvery: s.askEvery,
          askNewSites: s.askNewSites,
          accountLink: s.accountLink,
          apps: s.apps,
          pages: await pageOrigins(s),
          links: s.links.map((l) => ({ id: l.id, name: l.name, connected: [...callers.values()].some((c) => c.key.startsWith("link:") && c.from === l.name) })),
          callers: [...callers.values()].map((c) => ({ client: c.client, from: c.from })),
          allowed: s.allowed,
          blocked: s.blocked,
          tabs: (await ourTabs()).map((t) => ({ id: t.id, title: t.title, url: t.url })),
          running: running.size,
        });
      case "ask-details": {
        if (!from.startsWith(chrome.runtime.getURL("approve.html"))) return reply(null);
        const a = asks.get(m.id);
        return reply(a ? { site: a.site, client: a.client, what: a.what } : null);
      }
      case "ask-answer":
        if (!from.startsWith(chrome.runtime.getURL("approve.html")) || !["once", "always", "deny"].includes(m.answer)) return reply(false);
        answer(m.id, m.answer);
        return reply(true);
      case "pause":
        await save({ paused: m.paused });
        if (m.paused) await stopAll();
        else void scan(true);
        await badge();
        return reply(true);
      case "tab-check":
        return reply({ why: refusal(m.url, { apps: await ownOrigins(s), blocked: s.blocked, use: "look" }) });
      case "share-tab": {
        const tab = await chrome.tabs.get(m.tabId);
        const why = refusal(tab.url ?? "", { apps: await ownOrigins(s), blocked: s.blocked, use: "look" });
        if (why) return reply({ error: why });
        await addToGroup(m.tabId);
        return reply({ ok: true });
      }
      case "pair-app": {
        // Only an app that is showing a code answers a pairing (the others say no without counting a try), so trying
        // each port in turn finds it; its own answer (a wrong code) is the one worth showing.
        let error = say("background.noNeuralgtrAppIsWaiting");
        for (const port of LINK_PORTS) {
          if (sockets.has(port)) continue;
          const e = await connect(port, m.code);
          if (e === null) return reply({ error: null });
          if (!/Couldn't connect|didn't answer|not waiting|closed the link/i.test(e)) error = e;
        }
        return reply({ error });
      }
      case "forget-link":
        await save({ links: s.links.filter((l) => l.id !== m.id), ...(s.links.some((l) => l.id === m.id && l.account) ? { accountLink: false } : {}) });
        for (const ws of sockets.values()) ws.close();
        void scan();
        return reply(true);
      case "account-link":
        await save({ accountLink: m.on });
        if (m.on) void scan(true);
        return reply(true);
      case "forget-app":
        await save({ apps: s.apps.filter((o) => o !== m.origin) });
        await chrome.permissions.remove({ origins: [`${m.origin}/*`] }).catch(() => undefined);
        await registerBridge();
        for (const c of [...callers.values()]) if (c.from === m.origin) callers.delete(c.key);
        return reply(true);
      case "forget-site":
        await save({ allowed: s.allowed.filter((x) => x !== m.site) });
        await chrome.storage.session.set({ forNow: (await session()).forNow.filter((x) => x !== m.site) });
        return reply(true);
      case "block": {
        const e = m.entry.trim().toLowerCase();
        if (!e) return reply(false);
        await save({ blocked: m.on ? [...new Set([...s.blocked, e])] : s.blocked.filter((x) => x !== e) });
        return reply(true);
      }
      case "ask-every":
        await save({ askEvery: m.on });
        return reply(true);
      case "ask-new-sites":
        await save({ askNewSites: m.on });
        return reply(true);
    }
  })();
  return true;
});

/**
 * The bridge runs on NeuralGTR pages only (pageOrigins), kept in step with them. Pages already open there get it now
 * too, so signing in connects the open NeuralGTR tab without a reload (bridge.ts runs once per page).
 */
async function registerBridge() {
  const s = await settings();
  await chrome.scripting.unregisterContentScripts({ ids: ["bridge"] }).catch(() => undefined);
  const granted = [];
  for (const o of await pageOrigins(s)) if (await chrome.permissions.contains({ origins: [`${o}/*`] })) granted.push(`${o}/*`);
  if (!granted.length) return;
  await chrome.scripting.registerContentScripts([{ id: "bridge", matches: granted, js: ["bridge.js"], runAt: "document_start", allFrames: false, persistAcrossSessions: true }]);
  for (const tab of await chrome.tabs.query({ url: granted })) {
    if (tab.id !== undefined) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"] }).catch(() => undefined);
  }
}
// Signing in, changing the server, or Chrome's access to it changing moves the bridge with it.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes.server || changes.token)) return;
  void registerBridge();
  // A new sign-in pairs through the account again (and looks for the desktop app now); signing out forgets the key.
  accountKeyCache = null;
  if (changes.token?.newValue) void save({ accountLink: true }).then(() => scan(true));
});
chrome.permissions.onAdded.addListener(() => void registerBridge());
chrome.permissions.onRemoved.addListener(() => void registerBridge());
chrome.runtime.onInstalled.addListener(() => void registerBridge().then(badge));
// The toolbar button opens the side-panel chat; settings are in its menu (More → Settings).
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
chrome.runtime.onStartup.addListener(() => void badge());
