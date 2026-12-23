/**
 * What screen control (screen.ts) needs of the operating system: the screens and their pictures, macOS's permissions,
 * the stop key, and the glow, cursor and Pause/Stop bar over the screen. Here with Electron. The host program of the
 * native app has its own of the same shape, with `ngtr-input --screen` (src/app-host/screen-system.ts,
 * docs/product/desktop-core.md#screen-control). Nothing is decided here: which app may be used is screen.ts's.
 */

import path from "node:path";

import { BrowserWindow, desktopCapturer, globalShortcut, screen, session, systemPreferences } from "electron";

import { bundleIdIn } from "../programs.js";

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Display {
  id: number;
  bounds: Rectangle;
  /** Without the menu bar, the taskbar and the Dock. */
  workArea: Rectangle;
  scaleFactor: number;
}
export interface Picture {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  toJPEG(quality: number): Buffer;
}
/** A screen or a window the system can picture. */
export interface Source {
  /** `window:<the system's window id>:<n>` for a window. */
  id: string;
  name: string;
  display_id: string;
  thumbnail: Picture;
}
export type OverlayAction = "pause" | "resume" | "stop";

/** The processes NeuralGTR's windows belong to. */
export const ownPids = (): number[] => [process.pid];

/** Brings what the functions below answer up to date. Electron always knows. */
export const refresh = async (): Promise<void> => undefined;

export const recordingAllowed = (): boolean => systemPreferences.getMediaAccessStatus("screen") === "granted";
export const accessibilityAllowed = (): boolean => systemPreferences.isTrustedAccessibilityClient(false);
/** Has macOS list NeuralGTR under Accessibility and show its own prompt. */
export const askAccessibility = async (): Promise<void> => void systemPreferences.isTrustedAccessibilityClient(true);

/** The app's id as macOS keeps permissions for it, from the running app's Info.plist; none outside a .app bundle. */
export const bundleId = (): string | undefined => bundleIdIn(path.join(path.dirname(process.execPath), ".."));

/** Every screen, the main one first. */
export function displays(): Display[] {
  const main = screen.getPrimaryDisplay();
  return [main, ...screen.getAllDisplays().filter((d) => d.id !== main.id)];
}

/** Windows: the app's own coordinates as physical pixels. */
export const toPhysical = (p: { x: number; y: number }): { x: number; y: number } => screen.dipToScreenPoint(p);

/**
 * Pictures of every screen or window at most this large. Rejects when the system doesn't share them. `window` is the one that
 * is wanted, for the native app's side, which can take it alone; Electron gives them all.
 */
export const sources: (kind: "screen" | "window", size: { width: number; height: number }, window?: number) => Promise<Source[]> = (kind, size) =>
  desktopCapturer.getSources({ types: [kind], thumbnailSize: size, fetchWindowIcons: false });

/** Esc, wherever the user is, calls `fn`; null gives the key back. Done once it resolves. */
export async function stopKey(fn: (() => void) | null): Promise<void> {
  const held = globalShortcut.isRegistered("Escape");
  if (fn && !held) globalShortcut.register("Escape", fn);
  if (!fn && held) globalShortcut.unregister("Escape");
}

// ── The overlay and the bar ───────────────────────────────────────────────────────────────────────────────────────

/** How long the cursor glides to a point before the click, so the user can follow it (the extension's GLIDE_MS). */
export const GLIDE_MS = 420;

const BLUE = "47, 107, 255";

const OVERLAY_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent}
#glow{position:fixed;inset:0;box-shadow:inset 0 0 0 3px rgba(${BLUE},.9),inset 0 0 40px 10px rgba(${BLUE},.38);animation:b 2.4s ease-in-out infinite}
body.paused #glow{animation:none;box-shadow:inset 0 0 0 3px rgba(240,160,40,.9),inset 0 0 32px 8px rgba(240,160,40,.3)}
@keyframes b{50%{box-shadow:inset 0 0 0 2px rgba(${BLUE},.6),inset 0 0 22px 4px rgba(${BLUE},.22)}}
#cur{position:fixed;left:0;top:0;display:flex;align-items:flex-start;gap:4px;transition:transform ${GLIDE_MS}ms cubic-bezier(.22,.8,.3,1);will-change:transform}
#cur span{margin-top:16px;font:600 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;background:#2f6bff;border-radius:999px;padding:4px 7px;box-shadow:0 1px 3px rgba(0,0,0,.3)}
#rip{position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid rgba(${BLUE},.9);opacity:0;box-sizing:border-box}
@media (prefers-reduced-motion: reduce){#glow{animation:none}#cur{transition:none}}
</style><div id="glow"></div><div id="rip"></div><div id="cur"><svg viewBox="0 0 24 24" width="22" height="22" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))"><path d="M4 2.5 19.5 12l-6.6 1.6 3.9 7-2.9 1.5-3.8-7.1L5 19.4Z" fill="#2f6bff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span>NeuralGTR</span></div>
<script>
const cur=document.getElementById("cur"),rip=document.getElementById("rip");
const at=(x,y)=>cur.style.transform="translate("+(x-4)+"px,"+(y-2.5)+"px)";
cur.style.transition="none";at(innerWidth/2,innerHeight/2);void cur.offsetWidth;cur.style.transition="";
window.ngtrMove=(x,y)=>at(x,y);
window.ngtrRipple=(x,y)=>{rip.style.left=x+"px";rip.style.top=y+"px";rip.animate([{opacity:1,transform:"scale(.3)"},{opacity:0,transform:"scale(1.4)"}],{duration:500,easing:"ease-out"})};
window.ngtrPaused=(p)=>document.body.classList.toggle("paused",p);
</script>`;

/** The bar's buttons are plain links the main process catches (no script, no preload in that window). */
const ACTION = "https://neuralgtr.invalid/";

function barHtml(paused: boolean): string {
  const link = "color:#fff;text-decoration:none;font-weight:600;padding:5px 10px;border-radius:7px;background:rgba(255,255,255,.14)";
  return `<!doctype html><meta charset="utf-8"><body style="margin:0;background:transparent;font:13px system-ui,-apple-system,'Segoe UI',sans-serif;user-select:none">
<div style="display:flex;align-items:center;gap:10px;height:40px;padding:0 6px 0 14px;border-radius:12px;background:rgba(20,24,36,.92);color:#fff;box-sizing:border-box">
<span style="width:8px;height:8px;border-radius:50%;background:${paused ? "#f0a028" : "#2f6bff"}"></span>
<span style="flex:1;white-space:nowrap">${paused ? "Screen control paused" : "NeuralGTR is using your screen"}</span>
<a href="${ACTION}${paused ? "resume" : "pause"}" style="${link}">${paused ? "Resume" : "Pause"}</a>
<a href="${ACTION}stop" style="${link};background:#d64545">Stop</a>
<span style="opacity:.6;font-size:11px;padding-right:6px">Esc</span></div></body>`;
}

const html = (s: string) => `data:text/html;charset=utf-8,${encodeURIComponent(s)}`;

/** A window of the overlay or the bar: no Node, no navigation, no permissions, kept out of screenshots. */
function chromeWindow(bounds: Rectangle, clickable: boolean): BrowserWindow {
  const ses = session.fromPartition("screen-control");
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  const w = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    enableLargerThanScreen: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, backgroundThrottling: false },
  });
  w.setAlwaysOnTop(true, "screen-saver");
  // skipTransformProcessType: without it macOS's process type is switched, which hides every NeuralGTR window and the
  // Dock icon for a moment each time an overlay is made (the app seemed to vanish when screen control started).
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  w.setContentProtection(true);
  if (!clickable) w.setIgnoreMouseEvents(true);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return w;
}

let glow: BrowserWindow | null = null;
let bar: BrowserWindow | null = null;
const shown = () => [glow, bar].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
const run = (script: string) => void glow?.webContents.executeJavaScript(script).catch(() => {});

/** The glow, NeuralGTR's cursor and the bar. */
export const overlay = {
  /** Puts them on a screen (made the first time); `onAction` hears the bar's buttons. */
  async show(d: Display, onAction: (what: OverlayAction) => void): Promise<void> {
    if (!glow || glow.isDestroyed()) {
      glow = chromeWindow(d.bounds, false);
      void glow.loadURL(html(OVERLAY_HTML)).then(() => glow?.showInactive());
    } else glow.setBounds(d.bounds);
    const width = 380;
    const at = { x: Math.round(d.workArea.x + (d.workArea.width - width) / 2), y: d.workArea.y + 10, width, height: 40 };
    if (!bar || bar.isDestroyed()) {
      bar = chromeWindow(at, true);
      // Pause, Resume and Stop are links; nothing else may load here.
      bar.webContents.on("will-navigate", (ev, url) => {
        ev.preventDefault();
        const what = url.startsWith(ACTION) ? url.slice(ACTION.length) : "";
        if (what === "pause" || what === "resume" || what === "stop") onAction(what);
      });
      void bar.loadURL(html(barHtml(false))).then(() => bar?.showInactive());
    } else bar.setBounds(at);
    // A window can't be placed over the menu bar on macOS when it is made; it can be moved there after.
    glow.setBounds(d.bounds);
  },
  /** Out of the way for a picture, and back. */
  async hide(on: boolean): Promise<void> {
    for (const w of shown()) {
      if (process.platform !== "linux") w.setOpacity(on ? 0 : 1);
      else if (on) w.hide();
      else w.showInactive();
    }
  },
  pause(on: boolean): void {
    void bar?.loadURL(html(barHtml(on)));
    run(`ngtrPaused(${on})`);
  },
  /** The cursor glides to a point of the screen it is on. */
  move: (p: { x: number; y: number }): void => run(`ngtrMove(${p.x},${p.y})`),
  ripple: (p: { x: number; y: number }): void => run(`ngtrRipple(${p.x},${p.y})`),
  /** The glow's window id as the input helper knows it (skipped when it looks for the app under a point). */
  ids(): number[] {
    const id = Number(glow && !glow.isDestroyed() ? glow.getMediaSourceId().split(":")[1] : NaN);
    return Number.isFinite(id) ? [id] : [];
  },
  close(): void {
    for (const w of shown()) w.destroy();
    glow = bar = null;
  },
};
