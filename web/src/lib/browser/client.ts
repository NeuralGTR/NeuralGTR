/**
 * Chats' side of the browser extension (docs/product/browser-extension.md). In a browser, the page talks to the
 * extension through its bridge (extension/src/bridge.ts, injected only into NeuralGTR pages the user paired) over
 * window messages. In NeuralGTR Desktop, whose window has no extensions, calls go to the agent host, which holds the
 * link to the user's browser (lib/agent/node/browser-link.ts). Either way the extension asks the user about each new
 * site itself, so nothing here is a permission check.
 */

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { uuid } from "@/lib/secure-context";

import type { BrowserCallResult, BrowserLinkStatus } from "./link";
import { BROWSER_PROTOCOL, type BrowserToolName, type FromExtension, type ToExtension } from "./tools";

const TO = "neuralgtr-browser:to-extension";
const FROM = "neuralgtr-browser:from-extension";
const READY = "neuralgtr-browser:ready";
/** A call that hasn't answered by now has failed (the extension's own waits are shorter). */
const CALL_TIMEOUT_MS = 180_000;

export type BrowserState = { connected: false } | { connected: true; browser: string; version: string };

let state: BrowserState = { connected: false };
/** The signed-in account has the extension signed in somewhere (SessionInfo.extension, set by useAccount). */
let onAccount = false;
const listeners = new Set<() => void>();
const pending = new Map<string, (r: BrowserCallResult) => void>();
let started = false;

function set(next: BrowserState) {
  state = next;
  for (const l of listeners) l();
}

const post = (msg: ToExtension) => window.postMessage({ channel: TO, msg }, location.origin);

function start() {
  if (started || typeof window === "undefined" || desktopBridge()) return;
  started = true;
  window.addEventListener("message", (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data as { channel?: string; msg?: unknown } | null;
    if (!d) return;
    if (d.channel === READY) return post({ type: "hello", protocol: BROWSER_PROTOCOL, client: "NeuralGTR chat" });
    if (d.channel !== FROM || !d.msg || typeof d.msg !== "object") return;
    const m = d.msg as FromExtension | { type: "disconnected" };
    if (m.type === "welcome") set({ connected: true, browser: String(m.browser), version: String(m.version) });
    else if (m.type === "disconnected") {
      set({ connected: false });
      for (const [id, done] of pending) {
        pending.delete(id);
        done({ ok: false, output: "The browser extension went away during the call (it was reloaded, paused or removed)." });
      }
    } else if (m.type === "result") {
      const done = pending.get(String(m.id));
      if (!done) return;
      pending.delete(String(m.id));
      done({ ok: !!m.ok, output: String(m.output ?? ""), ...(typeof m.image === "string" && m.image.startsWith("data:image/") ? { image: m.image } : {}) });
    }
  });
  // The bridge may have loaded first: ask it to say hello again.
  post({ type: "hello", protocol: BROWSER_PROTOCOL, client: "NeuralGTR chat" });
}

/** Whether chats can use the browser now: the extension answered on this page, or (desktop) a browser is paired. */
export function browserState(): BrowserState {
  start();
  return state;
}

/** Notes what the account says (useAccount): whether the extension is signed in to it, in this browser or another. */
export function noteAccountExtension(on: boolean) {
  onAccount = on;
}

/** Whether the extension is signed in to the user's account, connected to this page or not. */
export const accountHasExtension = () => onAccount;

export function onBrowserChange(f: () => void): () => void {
  start();
  listeners.add(f);
  return () => listeners.delete(f);
}

/** In the desktop app: the host's link, refreshed by the caller (Settings → Code → Browser extension). */
export async function desktopBrowserStatus(): Promise<BrowserLinkStatus | null> {
  if (!desktopBridge()) return null;
  try {
    const s = await desktopCall<BrowserLinkStatus>("agent:command", { type: "browser.status" });
    const c = s.connected[0];
    // Signed in to an account, an extension on the same account pairs within its next look (every 30 s).
    set(s.paired > 0 || s.account ? { connected: true, browser: c?.browser ?? "Browser (not open now)", version: c?.version ?? "" } : { connected: false });
    return s;
  } catch {
    return null;
  }
}

export const desktopBrowserCommand = (type: "browser.pair" | "browser.pair-cancel") => desktopCall<BrowserLinkStatus | undefined>("agent:command", { type });

const NOT_CONNECTED =
  "The browser extension isn't connected to this page. Ask the user to install NeuralGTR for Chrome, open its menu on this page and choose Connect this page (docs: Browser extension).";

/** Runs one user_browser_* call. Stop ends the wait here (the extension finishes or times out the step on its own). */
export async function runBrowserTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<BrowserCallResult> {
  const stopped = new Promise<BrowserCallResult>((resolve) => {
    if (signal.aborted) resolve({ ok: false, output: "Stopped." });
    signal.addEventListener("abort", () => resolve({ ok: false, output: "Stopped." }), { once: true });
  });
  if (desktopBridge()) {
    const call = desktopCall<BrowserCallResult>("agent:command", { type: "browser.call", tool: name, args }).catch((e: unknown) => ({
      ok: false,
      output: e instanceof Error ? e.message : String(e),
    }));
    return Promise.race([call, stopped]);
  }
  start();
  if (!state.connected) return { ok: false, output: NOT_CONNECTED };
  const id = uuid();
  const result = new Promise<BrowserCallResult>((resolve) => {
    pending.set(id, resolve);
    setTimeout(() => {
      if (pending.delete(id)) resolve({ ok: false, output: "The browser didn't answer in 3 minutes." });
    }, CALL_TIMEOUT_MS);
  });
  post({ type: "call", id, tool: name as BrowserToolName, args, client: "NeuralGTR chat" });
  const r = await Promise.race([result, stopped]);
  if (signal.aborted && pending.delete(id)) post({ type: "cancel", id });
  return r;
}
