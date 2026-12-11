/**
 * Screen control (docs/product/desktop.md#screen-control): chats and Code see the screen and click, type, scroll and
 * press keys in the computer's apps. On wherever its input helper is installed (owner, 2026-11-30).
 *
 * Everything is decided here, in the main process, never in the page. The first screen call ever asks the user in a
 * native dialog whether NeuralGTR may use the screen, and the answer is kept (`screen-control.json`): a yes makes asking
 * the model the go-ahead from then on (owner, 2026-11-28), a no turns the tools off until the user turns screen control
 * on again in Settings. A model's own question in the chat never counts as the answer: a page or file it read could fake
 * one. "Ask before using each app" asks again at each start and then per app. Terminals, system settings and password managers are refused either way
 * (screen-rules.ts); on Wayland, where no program can tell which app is where, every action is asked about. On macOS
 * the first use needs Accessibility and Screen Recording: the window shows its setup (`screen:setup`) instead. The input itself goes through `ngtr-input` (desktop/native/input), which checks right before posting
 * that the approved app is still the one there.
 *
 * While it runs the screen's edges glow and NeuralGTR's cursor glides to each point (an overlay window that ignores
 * the mouse, like the browser extension's in a tab), and a bar offers Pause and Stop; Esc stops it too.
 *
 * Background app control (the app_* tools, docs/product/desktop.md#background-app-control) uses one named app's
 * window instead: a picture of that window alone, and input the helper delivers to that window without the user's
 * pointer or keyboard, so the user keeps working. It shares the first-use answer, the refused apps and "Ask before
 * using each app" (asked per app, before its first picture), but has no glow, bar or Esc key: nothing on the screen
 * moves. The chat's own Stop ends the turn; it ends by itself after IDLE_MS without a call.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

import { BrowserWindow, app, desktopCapturer, dialog, globalShortcut, screen, session, shell, systemPreferences, type Display } from "electron";

import { isAppUrl } from "../policy.js";

import { hostPath, onHost } from "./host-command.js";
import { ToolError } from "./rules.js";
import {
  APP_TOOLS,
  IDLE_MS,
  SHOT_WIDTH,
  START_QUESTION,
  backgroundQuestion,
  describeApps,
  findApp,
  findInstalled,
  openQuestion,
  openRefusal,
  parseDesktopEntry,
  type InstalledApp,
  parseAppCall,
  pickWindow,
  toWindow,
  type AppShot,
  type AppWindow,
  actionQuestion,
  appKey,
  appQuestion,
  approved,
  isOn,
  isPaused,
  parseScreenCall,
  refusal,
  shotSize,
  toScreen,
  transition,
  type ScreenAction,
  type ScreenApp,
  type ScreenEvent,
  type ScreenPhase,
  type Shot,
} from "./screen-rules.js";
import type { ToolResult } from "./tools.js";
import { systemLocale, translator } from "../i18n.js";

const say = translator("desktop.dialogs", () => systemLocale(app.getPreferredSystemLanguages()));

/** How long the cursor glides to a point before the click, so the user can follow it (the extension's GLIDE_MS). */
const GLIDE_MS = 420;
const CALL_MS = 15_000;
/** The Wayland portal waits for the user's answer in its own dialog. */
const START_MS = 180_000;

let binary: string | null = null;
/** Whether Screen Recording was allowed when the app started: macOS applies a new grant only after a restart. */
let recordingAtLaunch = false;

const recordingNow = () => systemPreferences.getMediaAccessStatus("screen") === "granted";

/** Set once at start: where `ngtr-input` is. */
export function useScreenControl(file: string): void {
  binary = existsSync(file) ? file : null;
  recordingAtLaunch = process.platform === "darwin" && recordingNow();
}

/**
 * For the page: whether to offer the screen tools (`enabled`: installed, and the user hasn't said no) and whether this
 * copy has screen control at all (`installed`, so Settings can offer to turn it back on).
 */
export const screenStatus = () => ({ enabled: binary !== null && screenSettings().access !== "denied", installed: binary !== null, background: backgroundPossible() });

/** Background app control needs a system that says which window is which: not Wayland (as `ngtr-input` decides). */
const backgroundPossible = () => binary !== null && !(process.platform === "linux" && (process.env.XDG_SESSION_TYPE === "wayland" || !!process.env.WAYLAND_DISPLAY));

// ── Setup and settings ────────────────────────────────────────────────────────────────────────────────────────────

/** `restart`: allowed in System Settings, but macOS applies it only once NeuralGTR restarts. */
export type Permission = "granted" | "missing" | "restart";
export interface ScreenPermissions {
  /** Only macOS asks the user for these; elsewhere both are always granted. */
  needed: boolean;
  accessibility: Permission;
  screenRecording: Permission;
}

/** What the system lets NeuralGTR do: Accessibility to click and type, Screen Recording to take screenshots. */
export function screenPermissions(): ScreenPermissions {
  if (process.platform !== "darwin") return { needed: false, accessibility: "granted", screenRecording: "granted" };
  const recording = recordingNow();
  return {
    needed: true,
    accessibility: systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "missing",
    screenRecording: !recording ? "missing" : recordingAtLaunch ? "granted" : "restart",
  };
}

export type SettingsPane = "accessibility" | "screen-recording";

/** Opens the pane in System Settings, with NeuralGTR already listed there (the system adds it on its first request). */
export async function openScreenSettings(pane: SettingsPane): Promise<void> {
  if (process.platform !== "darwin") return;
  const perms = screenPermissions();
  if ((pane === "accessibility" ? perms.accessibility : perms.screenRecording) === "missing") await resetStaleGrant(pane);
  if (pane === "accessibility") systemPreferences.isTrustedAccessibilityClient(true);
  else await requestRecording();
  await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane === "accessibility" ? "Accessibility" : "ScreenCapture"}`);
}

/**
 * Asks macOS for Screen Recording the documented way (CGRequestScreenCaptureAccess, through `ngtr-input`, which macOS
 * counts as NeuralGTR): that lists NeuralGTR in System Settings → Screen Recording and shows the system's prompt. A
 * screenshot attempt (desktopCapturer) doesn't list the app on current macOS, which left nothing to switch on.
 */
async function requestRecording(): Promise<void> {
  if (!binary) return;
  const h = new Helper(binary);
  try {
    await h.call({ op: "record", prompt: true });
  } catch {
    // The pane still opens; the dialog says what to do if NeuralGTR isn't listed.
  } finally {
    h.kill();
  }
}

/**
 * Clears this app's own entry for a permission it doesn't have, before asking again. macOS ties a grant to the app's
 * signature, so after an update with a new one (every ad hoc build, docs/product/desktop.md#screen-control) System
 * Settings still shows NeuralGTR switched on while the new build counts as not allowed, and switching it on again does
 * nothing. Reset, the request adds a fresh entry that works. Only our own bundle id (read from the running app's
 * Info.plist; none outside a .app bundle) and only a permission that is missing, so a working grant is never touched.
 */
async function resetStaleGrant(pane: SettingsPane): Promise<void> {
  let id: string | undefined;
  try {
    id = /<key>CFBundleIdentifier<\/key>\s*<string>([\w.-]+)<\/string>/.exec(readFileSync(path.join(path.dirname(process.execPath), "..", "Info.plist"), "utf8"))?.[1];
  } catch {
    return;
  }
  if (!id) return;
  await new Promise<void>((done) => {
    const p = spawn("/usr/bin/tccutil", ["reset", pane === "accessibility" ? "Accessibility" : "ScreenCapture", id], { stdio: "ignore" });
    p.on("error", () => done());
    p.on("close", () => done());
  });
}

/**
 * Restarts NeuralGTR the normal way (running turns stop as on any quit; chats and sessions are saved), so a new Screen
 * Recording grant applies without macOS's own "Quit & Reopen", which ends the app abruptly.
 */
export function restartForScreenControl(): void {
  app.relaunch();
  app.quit();
}

/** The user's answer to "Let NeuralGTR see and use your screen?": `unset` until the first screen call asks it. */
export type ScreenAccess = "unset" | "allowed" | "denied";
export const SCREEN_ACCESS: readonly ScreenAccess[] = ["unset", "allowed", "denied"];

export interface ScreenSettings {
  /** Ask to start, then before the first click or key in each app. Off: asking the model is the go-ahead. */
  ask: boolean;
  access: ScreenAccess;
}

const settingsFile = () => path.join(app.getPath("userData"), "screen-control.json");

export function screenSettings(): ScreenSettings {
  try {
    const s = JSON.parse(readFileSync(settingsFile(), "utf8")) as Partial<ScreenSettings>;
    return { ask: s.ask === true, access: SCREEN_ACCESS.includes(s.access as ScreenAccess) ? (s.access as ScreenAccess) : "unset" };
  } catch {
    return { ask: false, access: "unset" };
  }
}

export function setScreenSettings(s: ScreenSettings): ScreenSettings {
  writeFileSync(settingsFile(), JSON.stringify(s));
  // Turning the questions on (or screen control off) applies now: apps allowed so far are asked about again.
  if ((s.ask || s.access === "denied") && isOn(phase)) stopScreenControl();
  if (s.ask || s.access === "denied") stopAppControl();
  return s;
}

/** Throws (and shows the window's setup) when macOS hasn't given NeuralGTR what screen control needs. */
function needSetup(trusted = true): void {
  const p = screenPermissions();
  if (!trusted) p.accessibility = "missing";
  const missing = [p.accessibility !== "granted" && "Accessibility", p.screenRecording === "missing" && "Screen Recording"].filter(Boolean);
  if (!missing.length && p.screenRecording !== "restart") return;
  const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && isAppUrl(w.webContents.getURL()));
  for (const w of wins) w.webContents.send("screen:setup", p);
  const w = wins.find((x) => x.isFocused()) ?? wins[0];
  if (w) {
    if (w.isMinimized()) w.restore();
    w.show();
  }
  throw new ToolError(
    missing.length
      ? `Screen control isn't set up on this Mac yet: it needs the ${missing.join(" and ")} permission${missing.length > 1 ? "s" : ""}. NeuralGTR is showing the user the steps now. Tell them to follow them, then ask again.`
      : "Screen Recording is allowed, but macOS applies it only after NeuralGTR restarts. NeuralGTR is showing the user a Restart button; tell them to use it, then ask again.",
  );
}

// ── The input helper ──────────────────────────────────────────────────────────────────────────────────────────────

type Reply = Record<string, unknown> & { ok: boolean; error?: string };

class Helper {
  private proc: ChildProcessWithoutNullStreams;
  private waiting: ((r: Reply) => void)[] = [];
  private chain: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.proc = spawn(file, [], { stdio: ["pipe", "pipe", "pipe"], env: {} });
    readline.createInterface({ input: this.proc.stdout }).on("line", (line) => {
      let r: Reply;
      try {
        r = JSON.parse(line) as Reply;
      } catch {
        r = { ok: false, error: "The input helper answered nonsense." };
      }
      this.waiting.shift()?.(r);
    });
    const gone = () => {
      for (const w of this.waiting.splice(0)) w({ ok: false, error: "The input helper stopped." });
    };
    this.proc.on("exit", gone);
    this.proc.on("error", gone);
  }

  /** One request at a time; an error reply becomes a ToolError with the helper's words. */
  call(req: Record<string, unknown>, timeoutMs = CALL_MS): Promise<Reply> {
    const run = () =>
      new Promise<Reply>((resolve, reject) => {
        const timer = setTimeout(() => reject(new ToolError("The input helper didn't answer.")), timeoutMs);
        this.waiting.push((r) => {
          clearTimeout(timer);
          if (r.ok) resolve(r);
          else reject(new ToolError(r.error ?? "The input helper refused."));
        });
        this.proc.stdin.write(`${JSON.stringify(req)}\n`);
      });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  kill(): void {
    this.proc.kill();
  }
}

// ── The overlay and the bar ───────────────────────────────────────────────────────────────────────────────────────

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
function chromeWindow(bounds: Electron.Rectangle, clickable: boolean): BrowserWindow {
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

// ── The session ───────────────────────────────────────────────────────────────────────────────────────────────────

let phase: ScreenPhase = { kind: "off" };
let helper: Helper | null = null;
/** False on Wayland: every action is asked about. */
let identifies = true;
let overlay: BrowserWindow | null = null;
let bar: BrowserWindow | null = null;
let shot: Shot | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
const resumers: { resolve: () => void; reject: (e: Error) => void }[] = [];
/** One screen action at a time, from every chat and session. */
let queue: Promise<unknown> = Promise.resolve();

function send(e: ScreenEvent): void {
  const was = phase;
  phase = transition(phase, e);
  if (!isOn(phase)) {
    if (isOn(was)) teardown();
    return;
  }
  if (isPaused(was) !== isPaused(phase)) {
    const p = isPaused(phase);
    void bar?.loadURL(html(barHtml(p)));
    void overlay?.webContents.executeJavaScript(`ngtrPaused(${p})`).catch(() => {});
    if (!p) for (const r of resumers.splice(0)) r.resolve();
  }
}

function teardown(): void {
  helper?.kill();
  helper = null;
  for (const w of [overlay, bar]) if (w && !w.isDestroyed()) w.destroy();
  overlay = bar = null;
  shot = null;
  if (idle) clearTimeout(idle);
  idle = null;
  if (globalShortcut.isRegistered("Escape")) globalShortcut.unregister("Escape");
  for (const r of resumers.splice(0)) r.reject(new ToolError(STOPPED));
}

/**
 * Added to every whole-screen picture where background control works: the prompt tells the model to use the screen
 * only as a last resort, and this reminds every model, whether or not it followed the prompt (docs/product/desktop.md#screen-control).
 */
const WHOLE_SCREEN_NOTE =
  "The whole-screen tools are taking over the user's screen, pointer and keyboard. For any step in a single app, use the app_* tools instead (app_screenshot, app_click, app_type, ...) so the user gets their computer back.";

const STOPPED = "The user stopped screen control. Don't use the screen tools again unless they ask.";

/** Ends screen control (the app is quitting, or the user's Stop). */
export function stopScreenControl(): void {
  send({ type: "stop" });
}

/**
 * A reply or Code turn that used the screen tools ended (`screen:done`): whole-screen control ends with it (the glow,
 * the bar and the Esc key go, rather than staying until IDLE_MS) and NeuralGTR's window comes back in front, where the
 * answer is; the live view of a background app closes. Background app control keeps its approvals until IDLE_MS, and
 * since it never took the screen, the user's own app stays in front.
 */
export function screenTurnEnded(): void {
  endLive();
  if (!isOn(phase)) return;
  stopScreenControl();
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && isAppUrl(w.webContents.getURL()));
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  if (process.platform === "darwin") app.focus({ steal: true });
  win.focus();
}

function stopKey(): void {
  if (!globalShortcut.isRegistered("Escape")) globalShortcut.register("Escape", stopScreenControl);
}

function primaryFirst(): Display[] {
  const main = screen.getPrimaryDisplay();
  return [main, ...screen.getAllDisplays().filter((d) => d.id !== main.id)];
}

/** Puts the overlay and the bar on a screen (made the first time). */
function showChrome(d: Display): void {
  if (!overlay || overlay.isDestroyed()) {
    overlay = chromeWindow(d.bounds, false);
    void overlay.loadURL(html(OVERLAY_HTML)).then(() => overlay?.showInactive());
  } else overlay.setBounds(d.bounds);
  const width = 380;
  const at = { x: Math.round(d.workArea.x + (d.workArea.width - width) / 2), y: d.workArea.y + 10, width, height: 40 };
  if (!bar || bar.isDestroyed()) {
    bar = chromeWindow(at, true);
    // Pause, Resume and Stop are links; nothing else may load here.
    bar.webContents.on("will-navigate", (ev, url) => {
      ev.preventDefault();
      const what = url.startsWith(ACTION) ? url.slice(ACTION.length) : "";
      if (what === "pause" || what === "resume" || what === "stop") send({ type: what });
    });
    void bar.loadURL(html(barHtml(false))).then(() => bar?.showInactive());
  } else bar.setBounds(at);
  // A window can't be placed over the menu bar on macOS when it is made; it can be moved there after.
  overlay.setBounds(d.bounds);
}

/** The overlay's window id as the input helper knows it (skipped when it looks for the app under a point). */
function overlayId(): number[] {
  const id = Number(overlay && !overlay.isDestroyed() ? overlay.getMediaSourceId().split(":")[1] : NaN);
  return Number.isFinite(id) ? [id] : [];
}

const DENIED =
  "The user said no to screen control, so it is off. Don't ask for it again; do the task another way or tell them what you would have done. They can turn it on again in Settings → Tools → Screen control.";

/** The native dialog: free-standing (the app window may be behind the app in use), "Don't allow" by default. */
async function ask(q: { message: string; detail: string }, allow = say("allow")): Promise<boolean> {
  if (process.platform === "darwin") app.focus({ steal: true });
  const r = await dialog.showMessageBox({ type: "warning", message: q.message, detail: q.detail, buttons: [allow, say("dontAllow")], defaultId: 1, cancelId: 1, noLink: true });
  return r.response === 0;
}

/** The first use ever asks, and the answer is kept: a no turns the tools off until Settings turns them on again. */
async function firstUse(): Promise<void> {
  const s = screenSettings();
  if (s.access !== "unset") return;
  const yes = await ask(START_QUESTION);
  setScreenSettings({ ...s, access: yes ? "allowed" : "denied" });
  if (!yes) throw new ToolError(DENIED);
}

async function start(): Promise<void> {
  if (isOn(phase)) return;
  if (!binary) throw new ToolError("Screen control isn't installed in this copy of NeuralGTR.");
  needSetup();
  const asked = screenSettings().access === "unset";
  await firstUse();
  if (!asked && screenSettings().ask && !(await ask(START_QUESTION, "Start"))) throw new ToolError("The user didn't allow screen control this time. Ask them what to do instead.");
  const h = new Helper(binary);
  try {
    // The setup asks for Accessibility in the window; the helper's own system prompt stays off.
    const hello = await h.call({ op: "hello", prompt: false });
    if (!hello.trusted) needSetup(false);
    identifies = hello.identifies !== false;
    await h.call({ op: "start" }, START_MS);
  } catch (e) {
    h.kill();
    throw e;
  }
  helper = h;
  send({ type: "start" });
  stopKey();
}

function touch(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(stopScreenControl, IDLE_MS);
}

function whileOn(): void {
  if (!isOn(phase) || !helper) throw new ToolError(STOPPED);
}

async function unpaused(): Promise<void> {
  if (isPaused(phase)) await new Promise<void>((resolve, reject) => resumers.push({ resolve, reject }));
  whileOn();
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The app's own coordinates → the helper's: physical pixels on Windows and X11, the same points on macOS. */
function helperPoint(p: { x: number; y: number }, s: Shot): { x: number; y: number } {
  if (process.platform === "win32") return screen.dipToScreenPoint(p);
  if (process.platform === "linux") return { x: p.x * s.scaleFactor, y: p.y * s.scaleFactor };
  return p;
}

async function front(): Promise<ScreenApp | null> {
  return identifies ? (((await helper!.call({ op: "front" })).app as ScreenApp | null) ?? null) : null;
}

async function screenshot(display: number | null): Promise<ToolResult> {
  const all = primaryFirst();
  const d = all[display ?? 0];
  if (!d) throw new ToolError(`There ${all.length === 1 ? "is 1 screen" : `are ${all.length} screens`}: display ${all.length === 1 ? "0" : `0 to ${all.length - 1}`}.`);
  const inFront = await front();
  if (inFront) {
    const why = refusal(inFront, "screenshot", inFront.pid === process.pid);
    if (why) throw new ToolError(why);
  }
  showChrome(d);
  const size = shotSize(d.bounds);
  // The glow and the bar stay out of the picture (content protection where the system has it, hidden for a moment too).
  const chrome = [overlay, bar].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
  for (const w of chrome) {
    if (process.platform === "linux") w.hide();
    else w.setOpacity(0);
  }
  await wait(90);
  try {
    // Without the Screen Recording permission macOS gives no sources and Electron rejects ("Failed to get sources").
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size }).catch(() => []);
    const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[display ?? 0] ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) {
      // Screen Recording was taken away (or not applied yet) since screen control started: show the setup again.
      if (process.platform === "darwin") needSetup();
      throw new ToolError("No screenshot: the system didn't share the screen.");
    }
    const { width, height } = src.thumbnail.getSize();
    shot = { displayId: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor, width, height };
    const image = `data:image/jpeg;base64,${src.thumbnail.toJPEG(70).toString("base64")}`;
    const where = all.length > 1 ? ` (screen ${display ?? 0} of ${all.length})` : "";
    return {
      output: `Took a screenshot${where}, ${width}×${height}; it's attached. screen_click and screen_scroll take x and y in this picture's pixels.${inFront ? ` In front: ${inFront.name}.` : ""}${backgroundPossible() ? ` ${WHOLE_SCREEN_NOTE}` : ""}`,
      image,
    };
  } finally {
    for (const w of chrome) {
      if (w.isDestroyed()) continue;
      if (process.platform === "linux") w.showInactive();
      else w.setOpacity(1);
    }
  }
}

/**
 * May this action reach this app? Refused apps throw; an app not yet allowed this session is asked about. Returns
 * whether a question was shown (it took the keyboard focus away from the app).
 */
async function allow(target: ScreenApp | null, a: ScreenAction): Promise<boolean> {
  if (!identifies) {
    if (!(await ask(actionQuestion(a)))) throw new ToolError("The user didn't allow this. Ask them what to do instead.");
    return true;
  }
  if (!target) throw new ToolError("There's no app window there. Take a new screenshot.");
  const why = refusal(target, "input", target.pid === process.pid);
  if (why) throw new ToolError(why);
  const key = appKey(target);
  if (!screenSettings().ask || approved(phase, key)) return false;
  if (!(await ask(appQuestion(target)))) throw new ToolError(`The user didn't allow screen control in ${target.name}. Ask them what to do instead.`);
  whileOn();
  send({ type: "approve", app: key });
  return true;
}

async function act(a: Exclude<ScreenAction, { kind: "screenshot" }>): Promise<ToolResult> {
  const h = helper!;
  if (a.kind === "click" || a.kind === "scroll") {
    if (!shot) throw new ToolError("Take a screenshot first (screen_screenshot): x and y are pixels in it.");
    const s = shot;
    const p = toScreen(s, a.x, a.y);
    const hp = helperPoint(p.global, s);
    const point = { x: hp.x, y: hp.y, fx: p.fraction.x, fy: p.fraction.y };
    const target = identifies ? ((await h.call({ op: "at", ...point, skip: overlayId() })).app as ScreenApp | null) : null;
    await allow(target, a);
    // The cursor glides there first, so the user sees where it will click.
    void overlay?.webContents.executeJavaScript(`ngtrMove(${p.local.x},${p.local.y})`).catch(() => {});
    await wait(GLIDE_MS);
    await unpaused();
    const pid = target?.pid ?? null;
    if (a.kind === "click") await h.call({ op: "click", ...point, button: a.button, count: a.count, pid, skip: overlayId() });
    else await h.call({ op: "scroll", ...point, dx: a.dx, dy: a.dy, pid, skip: overlayId() });
    if (a.kind === "click") void overlay?.webContents.executeJavaScript(`ngtrRipple(${p.local.x},${p.local.y})`).catch(() => {});
    const name = target ? ` in ${target.name}` : "";
    return {
      output:
        a.kind === "click"
          ? `${a.count === 2 ? "Double-clicked" : a.count === 3 ? "Triple-clicked" : a.button === "right" ? "Right-clicked" : "Clicked"} at (${a.x}, ${a.y})${name}. Take a screenshot to see what changed.`
          : `Scrolled ${a.dy ? (a.dy > 0 ? "down" : "up") : a.dx > 0 ? "right" : "left"} at (${a.x}, ${a.y})${name}.`,
    };
  }
  const target = await front();
  if (await allow(target, a))
    if (identifies && target)
      // The question took the keyboard from the app; typing now would go nowhere (or be refused).
      return { output: `The user allowed ${target.name}. The question took the keyboard focus: click into ${target.name}'s window again, then repeat this.` };
  await unpaused();
  const pid = target?.pid ?? null;
  if (a.kind === "type") {
    await h.call({ op: "type", text: a.text, pid }, CALL_MS + a.text.length * 20);
    return { output: `Typed ${a.text.length} characters${target ? ` in ${target.name}` : ""}.` };
  }
  // Esc is the stop key while screen control runs; the model's own Esc goes through to the app.
  const escape = /^(esc|escape)$/i.test(a.keys);
  if (escape) globalShortcut.unregister("Escape");
  try {
    await h.call({ op: "key", keys: a.keys, pid });
  } finally {
    if (escape && isOn(phase)) stopKey();
  }
  return { output: `Pressed ${a.keys}${target ? ` in ${target.name}` : ""}.` };
}

// ── Background app control ────────────────────────────────────────────────────────────────────────────────────────

/** Its own helper, started on the first app call and ended after IDLE_MS without one (with the approvals). */
let bgHelper: Helper | null = null;
let bgIdle: ReturnType<typeof setTimeout> | null = null;
/** Apps allowed this time with "Ask before using each app" on (app keys). */
const bgApproved = new Set<string>();
/** Each app's last picture, by process id: app_click's x and y are its pixels. */
const appShots = new Map<number, AppShot>();

/** Ends background app control: the helper goes, and apps are asked about again next time. */
export function stopAppControl(): void {
  endLive();
  bgHelper?.kill();
  bgHelper = null;
  if (bgIdle) clearTimeout(bgIdle);
  bgIdle = null;
  bgApproved.clear();
  appShots.clear();
}

async function appHelper(): Promise<Helper> {
  if (bgHelper) return bgHelper;
  const h = new Helper(binary!);
  try {
    const hello = await h.call({ op: "hello", prompt: false });
    if (!hello.trusted) needSetup(false);
    if (hello.background !== true) throw new ToolError(NO_BACKGROUND);
  } catch (e) {
    h.kill();
    throw e;
  }
  bgHelper = h;
  return h;
}

const NO_BACKGROUND = "Background app control isn't available on this system (Wayland doesn't say which window is which). Use the screen_* tools instead.";

/** The apps' windows, front to back; NeuralGTR's own are never among them (the helper leaves them out too). */
async function appWindows(h: Helper): Promise<AppWindow[]> {
  const list = ((await h.call({ op: "windows" })).windows as AppWindow[] | undefined) ?? [];
  return list.filter((w) => w.pid !== process.pid);
}

/** May the model use this app? Refused apps throw; with "Ask before using each app" on, it is asked about once. */
async function allowApp(w: AppWindow, action: "input" | "screenshot"): Promise<void> {
  const why = refusal(w, action, w.pid === process.pid);
  if (why) throw new ToolError(why);
  const key = appKey(w);
  if (!screenSettings().ask || bgApproved.has(key)) return;
  if (!(await ask(backgroundQuestion(w)))) throw new ToolError(`The user didn't allow NeuralGTR to use ${w.name}. Ask them what to do instead.`);
  bgApproved.add(key);
}

/** One window's picture at most `width` wide, as the system has it even when other windows cover it; null if not shared. */
async function captureWindow(w: AppWindow, width: number): Promise<Electron.NativeImage | null> {
  const size = shotSize({ x: 0, y: 0, width: w.width, height: w.height });
  const scale = Math.min(1, width / size.width);
  const thumbnailSize = { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
  const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize, fetchWindowIcons: false }).catch(() => []);
  // Sources are "window:<id>:<n>"; on X11 the id can be the window manager's frame, so the title is the fallback.
  const byId = sources.find((s) => s.id.split(":")[1] === String(w.window));
  const byTitle = w.title ? sources.filter((s) => s.name === w.title) : [];
  const src = byId ?? (byTitle.length === 1 ? byTitle[0] : undefined);
  return src && !src.thumbnail.isEmpty() ? src.thumbnail : null;
}

/** The model's picture of one window: x and y in app_click are its pixels. */
async function windowShot(w: AppWindow): Promise<ToolResult> {
  const img = await captureWindow(w, SHOT_WIDTH);
  if (!img) {
    if (process.platform === "darwin" && screenPermissions().screenRecording !== "granted") needSetup();
    throw new ToolError(`No picture of ${w.name}'s window: the system didn't share it (it may be minimized or on another desktop). Ask the user to bring it back, or use screen_screenshot.`);
  }
  const { width, height } = img.getSize();
  appShots.set(w.pid, { pid: w.pid, window: w.window, width, height });
  return {
    output: `A picture of ${w.name}'s window "${w.title || "untitled"}", ${width}×${height}; it's attached. app_click and app_scroll take x and y in this picture's pixels. The user's own screen and pointer aren't touched.`,
    image: `data:image/jpeg;base64,${img.toJPEG(70).toString("base64")}`,
  };
}

// ── Opening apps ──────────────────────────────────────────────────────────────────────────────────────────────────
// app_open (docs/product/desktop.md#opening-an-app): starts an installed app, or asks a running one for a window,
// without bringing it in front of the user. Only apps the system lists as installed can be opened, never a program
// the model names, so it can't run commands; refused and read-only apps stay closed.

/** How long app_open waits for the app's first window. */
const OPEN_WAIT_MS = 10_000;

/** The apps installed here: .app bundles on macOS, Start menu shortcuts on Windows, .desktop entries on Linux. */
function installedApps(): InstalledApp[] {
  const list = (dir: string) => {
    try {
      return readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const home = os.homedir();
  const apps: InstalledApp[] = [];
  if (process.platform === "darwin") {
    for (const dir of ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", path.join(home, "Applications")])
      for (const e of list(dir))
        if (e.name.endsWith(".app")) {
          const bundle = path.join(dir, e.name);
          apps.push({ name: e.name.slice(0, -4), path: `${bundle}/`, launch: bundle });
        }
  } else if (process.platform === "win32") {
    const walk = (dir: string, depth: number) => {
      for (const e of list(dir)) {
        const p = path.join(dir, e.name);
        if (e.isDirectory() && depth < 3) walk(p, depth + 1);
        else if (/\.lnk$/i.test(e.name) && !/uninstall/i.test(e.name)) apps.push({ name: e.name.slice(0, -4), path: p, launch: p });
      }
    };
    for (const root of [process.env.ProgramData, process.env.APPDATA]) if (root) walk(path.join(root, "Microsoft", "Windows", "Start Menu", "Programs"), 0);
  } else {
    // Later folders win for the same id, as XDG_DATA_DIRS orders them: the user's own entries last.
    const data = (process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":").filter(Boolean);
    const dirs = [...data, "/var/lib/flatpak/exports/share", "/var/lib/snapd/desktop", path.join(home, ".local/share/flatpak/exports/share"), path.join(home, ".local/share")];
    const byId = new Map<string, InstalledApp>();
    for (const d of [...dirs].reverse()) {
      const dir = path.join(d, "applications");
      for (const e of list(hostPath(dir))) {
        if (!e.name.endsWith(".desktop") || byId.has(e.name)) continue;
        try {
          const found = parseDesktopEntry(readFileSync(path.join(hostPath(dir), e.name), "utf8"), path.join(dir, e.name));
          byId.set(e.name, found ?? { name: "", path: "", launch: "" });
        } catch {
          // An unreadable entry is skipped.
        }
      }
    }
    apps.push(...[...byId.values()].filter((a) => a.name));
  }
  return apps;
}

/** Starts the app without activating it (macOS `open -g`; Windows opens the shortcut; Linux `gio launch`). */
async function launchApp(a: InstalledApp): Promise<void> {
  if (process.platform === "win32") {
    const err = await shell.openPath(a.launch);
    if (err) throw new ToolError(`Couldn't open ${a.name}: ${err}`);
    return;
  }
  const [cmd, args, env] =
    process.platform === "darwin" ? ["/usr/bin/open", ["-g", "-a", a.launch], {}] : onHost("gio", ["launch", a.launch], os.homedir(), {});
  const fail = await new Promise<string | null>((resolve) => {
    const p = spawn(cmd, args, { env: { ...env, PATH: process.env.PATH ?? "/usr/bin:/bin" }, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("error", (e) => resolve(e.message));
    p.on("exit", (code) => resolve(code === 0 ? null : err.trim() || `exit ${code}`));
  });
  if (fail) throw new ToolError(`Couldn't open ${a.name}: ${fail.slice(0, 300)}`);
}

async function openApp(h: Helper, name: string): Promise<ToolResult> {
  const found = findInstalled(installedApps(), name);
  const why = openRefusal(found, false);
  if (why) throw new ToolError(why);
  if (screenSettings().ask && !(await ask(openQuestion(found)))) throw new ToolError(`The user didn't allow NeuralGTR to open ${found.name}. Ask them what to do instead.`);
  // Its windows: by the installed name, else by its program's name (a .desktop "Text Editor" runs as gedit).
  const program = found.path.endsWith("/") ? "" : path.basename(found.path).replace(/\.(exe|lnk)$/i, "");
  const windowsOf = (all: AppWindow[]) => {
    for (const n of [found.name, program].filter(Boolean))
      try {
        return findApp(all, n);
      } catch {
        // Try the next name.
      }
    return [];
  };
  const had = windowsOf(await appWindows(h));
  await launchApp(found);
  // A running app is asked to reopen, which gives most apps a window: wait briefly for a new one, or for a starting
  // app's first window.
  const until = Date.now() + (had.length ? 2000 : OPEN_WAIT_MS);
  let wins = had;
  while (Date.now() < until) {
    await wait(400);
    wins = windowsOf(await appWindows(h));
    if (wins.length > had.length) break;
  }
  if (!wins.length)
    return { output: `Started ${found.name} in the background, but it has no window yet (it may still be starting, or be waiting in a dialog). Call app_list in a moment.` };
  // Opening it was the user's yes for using it too.
  if (screenSettings().ask) bgApproved.add(appKey(wins[0]));
  const titles = wins.map((w) => `"${w.title || "untitled"}"`).join(", ");
  return { output: `${found.name} is open in the background. Its windows, front to back: ${titles}. Take an app_screenshot of ${wins[0].name} to see it.` };
}

// ── The live view ─────────────────────────────────────────────────────────────────────────────────────────────────
// While the model uses an app in the background, the chat (or Code session) that is replying shows that window live
// (docs/product/desktop.md#the-live-view): a small picture of it sent to the app's windows (`screen:live`) every
// LIVE_EVERY_MS, from the model's first call until LIVE_FOR_MS after its last one; `{ ended: true }` then closes it.
// Only the window the model is using is pictured, and only into NeuralGTR's own windows.

const LIVE_EVERY_MS = 700;
/** The model thinks between calls; the view stays this long after the last one, and the next call extends it. */
const LIVE_FOR_MS = 20_000;
const LIVE_WIDTH = 720;

/** The window being watched, until when, and where in it (fractions) the model last clicked or scrolled; null when closed. */
let live: { window: AppWindow; until: number; point?: { x: number; y: number } } | null = null;
/** The loop that sends frames, while one runs. */
let liveLoop: Promise<void> | null = null;

function sendLive(data: Record<string, unknown>): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && isAppUrl(w.webContents.getURL())) w.webContents.send("screen:live", data);
}

function watchLive(w: AppWindow, point?: { x: number; y: number }): void {
  // The pointer stays where it last acted while the model looks or types in the same window.
  const keep = live?.window.window === w.window ? live.point : undefined;
  live = { window: w, until: Date.now() + LIVE_FOR_MS, point: point ?? keep };
  liveLoop ??= (async () => {
    while (live && Date.now() < live.until) {
      const watched: AppWindow = live.window;
      const img = await captureWindow(watched, LIVE_WIDTH);
      if (img && live?.window.window === watched.window)
        sendLive({
          app: watched.name,
          title: watched.title,
          image: `data:image/jpeg;base64,${img.toJPEG(60).toString("base64")}`,
          ...img.getSize(),
          ...(live.point && { point: live.point }),
        });
      await wait(LIVE_EVERY_MS);
    }
    endLive();
  })().finally(() => {
    liveLoop = null;
  });
}

function endLive(): void {
  if (!live) return;
  live = null;
  sendLive({ ended: true });
}

/**
 * The live view's **Show window** (`screen:show-app`): brings the watched window to the front for the user. Only the
 * window the view shows right now, never one the page names, so a page can't raise any app it likes.
 */
export async function showLiveApp(): Promise<void> {
  if (!live) throw new Error("Nothing is being shown.");
  const w = live.window;
  await (await appHelper()).call({ op: "show", pid: w.pid, window: w.window });
}

async function appTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const a = parseAppCall(name, args);
  needSetup();
  await firstUse();
  const h = await appHelper();
  if (bgIdle) clearTimeout(bgIdle);
  bgIdle = setTimeout(stopAppControl, IDLE_MS);
  if (a.kind === "open") return openApp(h, a.app);
  const all = await appWindows(h);
  if (a.kind === "list") return { output: describeApps(all) };
  const wins = findApp(all, a.app);
  if (a.kind === "screenshot") {
    const w = pickWindow(wins, a.window);
    await allowApp(w, "screenshot");
    const shot = await windowShot(w);
    watchLive(w);
    return shot;
  }
  await allowApp(wins[0], "input");
  // Points need the app's last picture (its window, which may have moved since); keys and typing go to that window,
  // or the app's frontmost one.
  const shot = appShots.get(wins[0].pid);
  const w = (shot && wins.find((x) => x.window === shot.window)) ?? wins[0];
  const to = { pid: w.pid, window: w.window };
  if (a.kind === "click" || a.kind === "scroll") {
    if (!shot || shot.window !== w.window) throw new ToolError(`Take an app_screenshot of ${w.name} first: x and y are pixels in it.`);
    const at = { ...to, ...toWindow(shot, a.x, a.y) };
    watchLive(w, { x: at.fx, y: at.fy });
    if (a.kind === "scroll") {
      await h.call({ op: "app_scroll", ...at, dx: a.dx, dy: a.dy });
      return { output: `Scrolled ${a.dy ? (a.dy > 0 ? "down" : "up") : a.dx > 0 ? "right" : "left"} at (${a.x}, ${a.y}) in ${w.name}, in the background.` };
    }
    const r = await h.call({ op: "app_click", ...at, button: a.button, count: a.count });
    const what = a.count === 2 ? "Double-clicked" : a.count === 3 ? "Triple-clicked" : a.button === "right" ? "Right-clicked" : "Clicked";
    const how = r.how === "pressed" ? " (pressed the control there)" : r.how === "focused" ? " (put the cursor in the field there)" : "";
    return { output: `${what} at (${a.x}, ${a.y}) in ${w.name}${how}, in the background. Take an app_screenshot to see what changed.` };
  }
  watchLive(w);
  if (a.kind === "type") {
    await h.call({ op: "app_type", ...to, text: a.text }, CALL_MS + a.text.length * 20);
    return { output: `Typed ${a.text.length} characters in ${w.name}, in the background.` };
  }
  await h.call({ op: "app_key", ...to, keys: a.keys });
  return { output: `Pressed ${a.keys} in ${w.name}, in the background.` };
}

/** Runs one screen tool call (from `computer:tool`); refusals and errors come back as ToolErrors. */
export function screenTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const run = async (): Promise<ToolResult> => {
    if (!binary) throw new ToolError("Screen control isn't installed in this copy of NeuralGTR.");
    if (screenSettings().access === "denied") throw new ToolError(DENIED);
    if (APP_TOOLS.has(name)) return appTool(name, args);
    const a = parseScreenCall(name, args);
    await start();
    touch();
    await unpaused();
    const r = a.kind === "screenshot" ? await screenshot(a.display) : await act(a);
    touch();
    return r;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
