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
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

import { BrowserWindow, app, desktopCapturer, dialog, globalShortcut, screen, session, shell, systemPreferences, type Display } from "electron";

import { isAppUrl } from "../policy.js";

import { ToolError } from "./rules.js";
import {
  IDLE_MS,
  START_QUESTION,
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
export const screenStatus = () => ({ enabled: binary !== null && screenSettings().access !== "denied", installed: binary !== null });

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

const STOPPED = "The user stopped screen control. Don't use the screen tools again unless they ask.";

/** Ends screen control (the app is quitting, or the user's Stop). */
export function stopScreenControl(): void {
  send({ type: "stop" });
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
async function ask(q: { message: string; detail: string }, allow = "Allow"): Promise<boolean> {
  if (process.platform === "darwin") app.focus({ steal: true });
  const r = await dialog.showMessageBox({ type: "warning", message: q.message, detail: q.detail, buttons: [allow, "Don't allow"], defaultId: 1, cancelId: 1, noLink: true });
  return r.response === 0;
}

async function start(): Promise<void> {
  if (isOn(phase)) return;
  if (!binary) throw new ToolError("Screen control isn't installed in this copy of NeuralGTR.");
  needSetup();
  const s = screenSettings();
  if (s.access === "unset") {
    // The first use ever: the answer is kept, so a no turns the tools off until Settings turns them on again.
    const yes = await ask(START_QUESTION);
    setScreenSettings({ ...s, access: yes ? "allowed" : "denied" });
    if (!yes) throw new ToolError(DENIED);
  } else if (s.ask && !(await ask(START_QUESTION, "Start"))) throw new ToolError("The user didn't allow screen control this time. Ask them what to do instead.");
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
      output: `Took a screenshot${where}, ${width}×${height}; it's attached. screen_click and screen_scroll take x and y in this picture's pixels.${inFront ? ` In front: ${inFront.name}.` : ""}`,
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

/** Runs one screen tool call (from `computer:tool`); refusals and errors come back as ToolErrors. */
export function screenTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const run = async (): Promise<ToolResult> => {
    if (!binary) throw new ToolError("Screen control isn't installed in this copy of NeuralGTR.");
    if (screenSettings().access === "denied") throw new ToolError(DENIED);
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
