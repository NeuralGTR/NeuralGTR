/**
 * Screen control's rules (docs/product/desktop.md#screen-control), pure so they can be tested as tables: which apps it
 * may use, the session's lifecycle, the tools' arguments, and how a point in a screenshot becomes a point on the screen.
 * screen.ts drives it; host.ts routes the calls to it from `computer:tool`.
 */

import { ToolError } from "./rules.js";

/** Background app control's tools: one named app, without the user's pointer or keyboard (docs/product/desktop.md#background-app-control). */
export const APP_TOOLS = new Set(["app_list", "app_open", "app_screenshot", "app_click", "app_scroll", "app_type", "app_key"]);
export const SCREEN_TOOLS = new Set(["screen_screenshot", "screen_click", "screen_scroll", "screen_type", "screen_key", ...APP_TOOLS]);

/** Without a call for this long, screen control ends by itself (the glow goes, approvals are forgotten). */
export const IDLE_MS = 2 * 60_000;
/** The longest text one screen_type call may type. */
export const MAX_TYPE = 2000;
/** The widest screenshot sent to the model, in pixels. */
export const SHOT_WIDTH = 1600;

// ── Which apps ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ScreenApp {
  pid: number;
  name: string;
  path: string;
}

/**
 * - `blocked`: holds passwords or approves things (password managers, the system's credential prompts): no clicks or
 *   typing, and no screenshots while it is in front.
 * - `read-only`: may be seen, not used: terminals (commands go through run_terminal, asked one by one), system settings
 *   and process managers.
 * - `ask`: anything else, asked about once per app per session.
 */
export type AppClass = "blocked" | "read-only" | "ask";

const BLOCKED = [
  "1password",
  "bitwarden",
  "keepassxc",
  "keepass",
  "keepassx",
  "dashlane",
  "lastpass",
  "enpass",
  "keeper",
  "keeper password manager",
  "nordpass",
  "proton pass",
  "roboform",
  "keychain access",
  "passwords",
  "seahorse",
  "kwalletmanager",
  "kwalletmanager5",
  "securityagent",
  "coreautha",
  "credentialuibroker",
  "consent",
];

const TERMINALS = [
  "terminal",
  "iterm",
  "iterm2",
  "warp",
  "alacritty",
  "kitty",
  "wezterm",
  "wezterm-gui",
  "ghostty",
  "hyper",
  "tabby",
  "windowsterminal",
  "cmd",
  "powershell",
  "pwsh",
  "conhost",
  "openconsole",
  "gnome-terminal",
  "gnome-terminal-server",
  "konsole",
  "xterm",
  "tilix",
  "terminator",
  "xfce4-terminal",
  "ptyxis",
  "foot",
];

const SYSTEM = [
  "system settings",
  "system preferences",
  "systemsettings",
  "control",
  "mmc",
  "regedit",
  "gnome-control-center",
  "activity monitor",
  "taskmgr",
  "script editor",
  "disk utility",
];

/** The names an app goes by: its own name, its program's file name and its .app bundle, lowercased, without .exe / .app or a version. */
function names(app: Pick<ScreenApp, "name" | "path">): string[] {
  const norm = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/\.(exe|app|lnk|desktop)$/, "")
      // "1Password 7", "KeePass 2.57": the version isn't part of the name.
      .replace(/\s+v?\d+(\.\d+)*$/, "");
  const file = app.path.split(/[\\/]/).pop() ?? "";
  const bundle = /([^/]+)\.app\//i.exec(app.path)?.[1] ?? "";
  return [app.name, file, bundle].map(norm).filter(Boolean);
}

export function classifyApp(app: Pick<ScreenApp, "name" | "path">): { kind: AppClass; terminal?: boolean } {
  const n = names(app);
  if (n.some((x) => BLOCKED.includes(x))) return { kind: "blocked" };
  if (n.some((x) => TERMINALS.includes(x))) return { kind: "read-only", terminal: true };
  if (n.some((x) => SYSTEM.includes(x))) return { kind: "read-only" };
  return { kind: "ask" };
}

/** The key an approval is kept under: the program's path when known, else its name. */
export const appKey = (app: Pick<ScreenApp, "name" | "path">) => app.path || `name:${app.name.toLowerCase()}`;

/** Why the app can't be used for this action, or null. `own`: it is NeuralGTR itself (its windows and dialogs). */
export function refusal(app: ScreenApp, action: "input" | "screenshot", own: boolean): string | null {
  if (own) return action === "input" ? "That's NeuralGTR's own window: screen control can't click or type there." : null;
  const c = classifyApp(app);
  if (c.kind === "blocked")
    return action === "input"
      ? `${app.name} holds passwords or approvals, so screen control can't click or type there. Ask the user to do this step.`
      : `${app.name} is in front and it holds passwords or approvals, so no screenshot was taken. Ask the user to switch away from it first.`;
  if (c.kind === "read-only" && action === "input")
    return `${app.name} is read-only for screen control: it can be seen but not clicked or typed into. ${
      c.terminal ? "For a command, use run_terminal (the user approves each one)." : "Ask the user to do this step."
    }`;
  return null;
}

// ── The session ───────────────────────────────────────────────────────────────────────────────────────────────────

export type ScreenPhase = { kind: "off" } | { kind: "on"; paused: boolean; apps: readonly string[] };

export type ScreenEvent = { type: "start" } | { type: "approve"; app: string } | { type: "pause" } | { type: "resume" } | { type: "stop" };

export function transition(s: ScreenPhase, e: ScreenEvent): ScreenPhase {
  switch (e.type) {
    case "start":
      return s.kind === "off" ? { kind: "on", paused: false, apps: [] } : s;
    case "stop":
      return { kind: "off" };
    case "approve":
      return s.kind === "on" && !s.apps.includes(e.app) ? { ...s, apps: [...s.apps, e.app] } : s;
    case "pause":
      return s.kind === "on" ? { ...s, paused: true } : s;
    case "resume":
      return s.kind === "on" ? { ...s, paused: false } : s;
  }
}

export const isOn = (s: ScreenPhase) => s.kind === "on";
export const isPaused = (s: ScreenPhase) => s.kind === "on" && s.paused;
export const approved = (s: ScreenPhase, key: string) => s.kind === "on" && s.apps.includes(key);

// ── The tools' arguments ──────────────────────────────────────────────────────────────────────────────────────────

export type ScreenAction =
  | { kind: "screenshot"; display: number | null }
  | { kind: "click"; x: number; y: number; button: "left" | "right" | "middle"; count: 1 | 2 | 3 }
  | { kind: "scroll"; x: number; y: number; dx: number; dy: number }
  | { kind: "type"; text: string }
  | { kind: "key"; keys: string };

const num = (v: unknown, what: string): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) throw new ToolError(`${what} must be a number of pixels in the last screenshot.`);
  return n;
};

/** Checks a screen tool's arguments as the model sent them. */
export function parseScreenCall(name: string, a: Record<string, unknown>): ScreenAction {
  switch (name) {
    case "screen_screenshot": {
      if (a.display === undefined || a.display === null) return { kind: "screenshot", display: null };
      const d = Number(a.display);
      if (!Number.isInteger(d) || d < 0) throw new ToolError("display must be a screen number: 0, 1, ...");
      return { kind: "screenshot", display: d };
    }
    case "screen_click": {
      const button = a.button ?? "left";
      if (button !== "left" && button !== "right" && button !== "middle") throw new ToolError("button must be left, right or middle.");
      const count = Number(a.clicks ?? 1);
      if (count !== 1 && count !== 2 && count !== 3) throw new ToolError("clicks must be 1, 2 or 3.");
      return { kind: "click", x: num(a.x, "x"), y: num(a.y, "y"), button, count };
    }
    case "screen_scroll": {
      const amount = Number(a.amount ?? 3);
      if (!Number.isInteger(amount) || amount < 1 || amount > 20) throw new ToolError("amount must be 1 to 20.");
      const dir = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[String(a.direction ?? "")];
      if (!dir) throw new ToolError("direction must be up, down, left or right.");
      return { kind: "scroll", x: num(a.x, "x"), y: num(a.y, "y"), dx: dir[0] * amount, dy: dir[1] * amount };
    }
    case "screen_type": {
      if (typeof a.text !== "string" || !a.text) throw new ToolError("text must be the text to type.");
      if (a.text.length > MAX_TYPE) throw new ToolError(`text is too long: type at most ${MAX_TYPE} characters per call.`);
      return { kind: "type", text: a.text };
    }
    case "screen_key": {
      const keys = typeof a.keys === "string" ? a.keys.trim() : "";
      if (!keys || keys.length > 40) throw new ToolError('keys must be a key or a combination, e.g. "Enter" or "cmd+s".');
      return { kind: "key", keys };
    }
    default:
      throw new ToolError(`Unknown tool ${name}.`);
  }
}

// ── Background app control ────────────────────────────────────────────────────────────────────────────────────────

/** An app's window as `ngtr-input` lists it (front to back), in the helper's own units. */
export interface AppWindow extends ScreenApp {
  window: number;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AppAction =
  | { kind: "list" }
  | { kind: "open"; app: string }
  | { kind: "screenshot"; app: string; window: string | null }
  | { kind: "click"; app: string; x: number; y: number; button: "left" | "right" | "middle"; count: 1 | 2 | 3 }
  | { kind: "scroll"; app: string; x: number; y: number; dx: number; dy: number }
  | { kind: "type"; app: string; text: string }
  | { kind: "key"; app: string; keys: string };

/** Checks an app tool's arguments as the model sent them; the point and key rules are the screen tools'. */
export function parseAppCall(name: string, a: Record<string, unknown>): AppAction {
  if (name === "app_list") return { kind: "list" };
  const app = typeof a.app === "string" ? a.app.trim() : "";
  if (!app || app.length > 100) throw new ToolError("app must be the app's name, as app_list shows it.");
  switch (name) {
    case "app_open":
      return { kind: "open", app };
    case "app_screenshot": {
      const w = typeof a.window === "string" && a.window.trim() ? a.window.trim().slice(0, 200) : null;
      return { kind: "screenshot", app, window: w };
    }
    case "app_click":
    case "app_scroll":
    case "app_type":
    case "app_key": {
      const s = parseScreenCall(name.replace("app_", "screen_"), a);
      if (s.kind === "screenshot") throw new ToolError(`Unknown tool ${name}.`);
      return { ...s, app };
    }
    default:
      throw new ToolError(`Unknown tool ${name}.`);
  }
}

const lower = (s: string) => s.trim().toLowerCase();

/**
 * The windows of the app the model named, front to back: its name or program as app_list shows it, exactly first,
 * then the only app whose name starts with it or contains it. Throws with the open apps when none or several match.
 */
/**
 * The apps (or windows) whose name or program is `name`: the exact ones first, else those whose name starts with it,
 * else those with a word that starts with it, else (with `anywhere`) those that contain it. The model writes "notes",
 * "textedit.app" or "Excel".
 */
function matchName<T extends Pick<ScreenApp, "name" | "path">>(items: readonly T[], name: string, anywhere = true): T[] {
  const want = lower(name).replace(/\.(app|exe|lnk|desktop)$/, "");
  const pick = (test: (n: string) => boolean) => items.filter((w) => names(w).some(test));
  let found = pick((n) => n === want);
  if (!found.length) found = pick((n) => n.startsWith(want));
  if (!found.length) found = pick((n) => n.split(/[\s._-]+/).some((word) => word.startsWith(want)));
  if (!found.length && anywhere) found = pick((n) => n.includes(want));
  return found;
}

/**
 * The windows of the app the model named, front to back: its name or program as app_list shows it, exactly first,
 * then the only app whose name starts with it or contains it. Throws with the open apps when none or several match.
 */
export function findApp(windows: readonly AppWindow[], name: string): AppWindow[] {
  const found = matchName([...new Map(windows.map((w) => [w.pid, w])).values()], name);
  const distinct = [...new Set(found.map((w) => lower(w.name)))];
  if (!found.length)
    throw new ToolError(`No open window of "${name}". Open apps: ${openApps(windows)}. Use one of these names, or app_open to start "${name}".`);
  if (distinct.length > 1) throw new ToolError(`"${name}" matches ${distinct.length} apps: ${found.map((w) => w.name).join(", ")}. Name one exactly.`);
  // Several processes of one app (two copies): the frontmost one's windows.
  return windows.filter((w) => w.pid === found[0].pid);
}

// ── Opening apps ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * An app installed on this computer, as app_open finds it. `path` is what the refused lists check (the .app bundle,
 * the .desktop entry's program, the Start menu shortcut); `launch` is what starts it (the bundle, the .desktop file,
 * the shortcut). Only these can be opened: never a program the model names, so app_open can't run commands.
 */
export interface InstalledApp {
  name: string;
  path: string;
  launch: string;
}

/** A .desktop file's app (freedesktop Desktop Entry), or null for one that isn't a shown application. */
export function parseDesktopEntry(text: string, file: string): InstalledApp | null {
  const entry = /^\[Desktop Entry\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
  const field = (k: string) => new RegExp(`^${k}\\s*=\\s*(.*)$`, "m").exec(entry)?.[1].trim() ?? "";
  if (field("Type") !== "Application" || /^true$/i.test(field("NoDisplay")) || /^true$/i.test(field("Hidden"))) return null;
  const name = field("Name");
  // The program: Exec's first word, past `env VAR=x` and quotes; the refused lists match its file name.
  const words = field("Exec").match(/"[^"]*"|\S+/g) ?? [];
  let i = 0;
  if (words[i] === "env") for (i++; i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]); i++);
  const program = (words[i] ?? "").replace(/^"|"$/g, "");
  return name ? { name, path: program, launch: file } : null;
}

/**
 * The installed app the model named, or why not: its exact name or program, else the only one whose name starts with
 * it or has a word that does ("excel" is Microsoft Excel). Never a name found inside a word ("rm" isn't "Firmware"),
 * since a wrong match would start the wrong app.
 */
export function findInstalled(apps: readonly InstalledApp[], name: string): InstalledApp {
  const found = matchName(apps, name, false);
  const distinct = [...new Map(found.map((a) => [lower(a.name), a])).values()];
  if (!distinct.length) throw new ToolError(`No app called "${name}" is installed. Check the name with the user.`);
  if (distinct.length > 1) {
    const exact = distinct.filter((a) => lower(a.name) === lower(name));
    if (exact.length === 1) return exact[0];
    const some = distinct.slice(0, 8).map((a) => a.name);
    throw new ToolError(`"${name}" matches ${distinct.length} apps: ${some.join(", ")}${distinct.length > 8 ? ", …" : ""}. Name one exactly.`);
  }
  return distinct[0];
}

/** Why app_open won't start this app, or null: refused and read-only apps, and NeuralGTR itself, stay closed. */
export function openRefusal(app: Pick<ScreenApp, "name" | "path">, own: boolean): string | null {
  if (own) return "That's NeuralGTR itself: it's already open.";
  const c = classifyApp(app);
  if (c.kind === "blocked") return `${app.name} holds passwords or approvals, so screen control won't open it. Ask the user to do this step.`;
  if (c.kind === "read-only")
    return `${app.name} is read-only for screen control, so it won't open it. ${c.terminal ? "For a command, use run_terminal (the user approves each one)." : "Ask the user to do this step."}`;
  return null;
}

/** The window to use: the one whose title contains `title`, else the app's frontmost. */
export function pickWindow(wins: readonly AppWindow[], title: string | null): AppWindow {
  if (!title) return wins[0];
  const w = wins.find((x) => lower(x.title).includes(lower(title)));
  if (!w) throw new ToolError(`${wins[0].name} has no window titled "${title}". Its windows: ${wins.map((x) => `"${x.title || "untitled"}"`).join(", ")}.`);
  return w;
}

/** The open apps by name, front to back, each once. */
export const openApps = (windows: readonly AppWindow[]) => [...new Set(windows.map((w) => w.name))].join(", ") || "none";

/** app_list's answer: each app with its windows, and what it may be used for. */
export function describeApps(windows: readonly AppWindow[]): string {
  if (!windows.length) return "No app windows are open (minimized windows and other desktops don't count).";
  const byApp = new Map<number, AppWindow[]>();
  for (const w of windows) byApp.set(w.pid, [...(byApp.get(w.pid) ?? []), w]);
  const lines = [...byApp.values()].map((ws) => {
    const c = classifyApp(ws[0]);
    const note = c.kind === "blocked" ? " (off limits: holds passwords or approvals)" : c.kind === "read-only" ? " (read-only: screenshots only)" : "";
    const titles = ws.map((w) => `"${w.title || "untitled"}"`).join(", ");
    return `- ${ws[0].name}${note}: ${titles}`;
  });
  return `Open apps, front to back:\n${lines.join("\n")}\nUse app_screenshot with one of these names to see it.`;
}

/** The last picture of an app's window: x and y in app_click are its pixels. */
export interface AppShot {
  pid: number;
  window: number;
  width: number;
  height: number;
}

/** A point in an app's last picture → the same point as a fraction of its window (where the window is now). */
export function toWindow(shot: AppShot, x: number, y: number): { fx: number; fy: number } {
  if (x >= shot.width || y >= shot.height) throw new ToolError(`(${x}, ${y}) is outside the last app_screenshot, which is ${shot.width}×${shot.height}.`);
  return { fx: x / shot.width, fy: y / shot.height };
}

// ── Screenshots and points ────────────────────────────────────────────────────────────────────────────────────────

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The last screenshot: which screen (in the app's own coordinates) and the picture's size in pixels. */
export interface Shot {
  displayId: number;
  bounds: Rect;
  scaleFactor: number;
  width: number;
  height: number;
}

/** The picture's size for a screen: at most SHOT_WIDTH wide, the screen's shape kept. */
export function shotSize(bounds: Rect): { width: number; height: number } {
  const scale = Math.min(1, SHOT_WIDTH / bounds.width);
  return { width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) };
}

/**
 * A point in the last screenshot → the same point on the screen: `global` in the app's coordinates (DIP), `local`
 * within that screen (for the overlay's cursor), and `fraction` of the screen (for the Wayland portal).
 */
export function toScreen(shot: Shot, x: number, y: number) {
  if (x >= shot.width || y >= shot.height) throw new ToolError(`(${x}, ${y}) is outside the last screenshot, which is ${shot.width}×${shot.height}.`);
  const lx = (x * shot.bounds.width) / shot.width;
  const ly = (y * shot.bounds.height) / shot.height;
  return { global: { x: shot.bounds.x + lx, y: shot.bounds.y + ly }, local: { x: lx, y: ly }, fraction: { x: x / shot.width, y: y / shot.height } };
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const START_QUESTION = {
  message: "Let NeuralGTR see and use your screen?",
  detail:
    "It takes screenshots of your screen or of one app's window and sends them to the model you chose, and clicks, types and scrolls in your apps when you ask it to, in the background where it can. Terminals, system settings and password managers stay off limits. You can change your answer in Settings → Tools → Screen control.\n\nWhen it uses your whole screen, the edges glow; press Esc or Stop to end it. Working in one app in the background, it leaves your pointer and keyboard alone.",
};

export function openQuestion(app: Pick<ScreenApp, "name">): { message: string; detail: string } {
  return {
    message: `Let it open ${app.name} and use it in the background?`,
    detail: `It starts ${app.name} without bringing it in front of what you're doing, then can see its windows and click, type, scroll and press keys in them until it hasn't used ${app.name} for ${IDLE_MS / 60_000} minutes. Only allow apps you'd let someone use for you.`,
  };
}

export function backgroundQuestion(app: Pick<ScreenApp, "name">): { message: string; detail: string } {
  return {
    message: `Let it use ${app.name} in the background?`,
    detail: `It can see ${app.name}'s windows and click, type, scroll and press keys in them while you keep using your computer, until it hasn't used ${app.name} for ${IDLE_MS / 60_000} minutes. Only allow apps you'd let someone use for you.`,
  };
}

export function appQuestion(app: ScreenApp): { message: string; detail: string } {
  return {
    message: `Let it use ${app.name}?`,
    detail: `It can click, type, scroll and press keys in ${app.name} until screen control ends (Stop, Esc, or ${IDLE_MS / 60_000} minutes without use). Only allow apps you'd let someone use while you watch.`,
  };
}

/** Wayland doesn't say which app is where, so each action is asked about on its own. */
export function actionQuestion(a: ScreenAction): { message: string; detail: string } {
  const what =
    a.kind === "click"
      ? `${a.count === 2 ? "double-click" : a.count === 3 ? "triple-click" : a.button === "right" ? "right-click" : "click"} where the cursor points`
      : a.kind === "scroll"
        ? "scroll where the cursor points"
        : a.kind === "type"
          ? `type: ${a.text.length > 200 ? `${a.text.slice(0, 200)}…` : a.text}`
          : a.kind === "key"
            ? `press ${a.keys}`
            : "take a screenshot";
  return { message: `Let it ${what}?`, detail: "On Wayland the system doesn't tell NeuralGTR which app is there, so each click, key and typing is asked about." };
}
