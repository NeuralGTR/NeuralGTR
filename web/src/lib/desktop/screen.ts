/**
 * Screen control (docs/product/desktop.md#screen-control): tools that look at the computer's screen and click, type,
 * scroll and press keys in its apps, for chats and Code in the desktop app with computer access on. Standard OpenAI
 * function specs, so any capable model can use them. The desktop's main process runs every call (`computer:tool`):
 * the first use ever asks the user in a native dialog and keeps the answer, then the user's request is the go-ahead
 * (more native questions only if they turned on "Ask before using each app"), and terminals, system settings and
 * password managers are off limits. On macOS the first use opens the permission setup (screen-setup-machine.ts).
 * Offered while the desktop app reports it on: installed, and the user hasn't said no.
 */

import { desktopBridge, desktopCall } from "./desktop-bridge";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const px = (description: string) => ({ type: "integer", minimum: 0, description });

export const SCREEN_TOOL_NAMES = ["screen_screenshot", "screen_click", "screen_scroll", "screen_type", "screen_key"] as const;
export type ScreenToolName = (typeof SCREEN_TOOL_NAMES)[number];

export const isScreenTool = (name: string): name is ScreenToolName => (SCREEN_TOOL_NAMES as readonly string[]).includes(name);

export const SCREEN_TOOLS = [
  {
    type: "function",
    function: {
      name: "screen_screenshot",
      description:
        "Take a screenshot of the user's screen to see their apps. Do this first, and again after each action to see what changed: screen_click and screen_scroll take x and y in the pixels of the latest screenshot.",
      parameters: obj({ display: { type: "integer", minimum: 0, description: "Which screen: 0 is the main one (default)" } }, []),
    },
  },
  {
    type: "function",
    function: {
      name: "screen_click",
      description:
        "Click at a point in the latest screenshot (x, y in its pixels): a button, a field, a menu, a window to bring it forward. Aim at the middle of the thing.",
      parameters: obj(
        {
          x: px("Pixels from the left of the latest screenshot"),
          y: px("Pixels from the top of the latest screenshot"),
          button: { type: "string", enum: ["left", "right", "middle"], description: "Default left" },
          clicks: { type: "integer", enum: [1, 2, 3], description: "2 to double-click (open a file, select a word), 3 to select a line; default 1" },
        },
        ["x", "y"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "screen_scroll",
      description: "Scroll the window or list under a point in the latest screenshot.",
      parameters: obj(
        {
          x: px("Pixels from the left of the latest screenshot"),
          y: px("Pixels from the top of the latest screenshot"),
          direction: { type: "string", enum: ["up", "down", "left", "right"] },
          amount: { type: "integer", minimum: 1, maximum: 20, description: "Steps (lines) to scroll, default 3" },
        },
        ["x", "y", "direction"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "screen_type",
      description: "Type text into the app that has the keyboard, as if on a keyboard (click into the field first). A newline presses Enter. At most 2000 characters per call.",
      parameters: obj({ text: { type: "string", description: "The text to type" } }, ["text"]),
    },
  },
  {
    type: "function",
    function: {
      name: "screen_key",
      description:
        'Press a key or shortcut in the app that has the keyboard: "Enter", "Tab", "Escape", "Backspace", "Down", "PageDown", "F5", "cmd+s", "ctrl+shift+t". cmd means Command on macOS and Ctrl elsewhere.',
      parameters: obj({ keys: { type: "string", description: "One key, or modifiers and a key joined by +" } }, ["keys"]),
    },
  },
] as const;

/** Screen tools that only look: the ones Code's plan mode keeps. */
export const READING_SCREEN_TOOLS: readonly string[] = ["screen_screenshot"];

/** A short line for the transcript. */
export function describeScreenCall(name: string, args: Record<string, unknown>, running = false): string {
  const at = typeof args.x === "number" && typeof args.y === "number" ? ` at (${args.x}, ${args.y})` : "";
  switch (name) {
    case "screen_screenshot":
      return running ? "Looking at the screen" : "Looked at the screen";
    case "screen_click": {
      const kind = args.clicks === 2 ? "Double-click" : args.clicks === 3 ? "Triple-click" : args.button === "right" ? "Right-click" : "Click";
      return `${running ? `${kind}ing` : `${kind}ed`}${at}`;
    }
    case "screen_scroll":
      return `${running ? "Scrolling" : "Scrolled"} ${String(args.direction ?? "")}${at}`;
    case "screen_type": {
      const t = String(args.text ?? "").replace(/\s+/g, " ");
      return `${running ? "Typing" : "Typed"}: ${t.length > 60 ? `${t.slice(0, 60)}…` : t}`;
    }
    case "screen_key":
      return `${running ? "Pressing" : "Pressed"} ${String(args.keys ?? "")}`;
    default:
      return name;
  }
}

/** The system-prompt line when the screen tools are offered. */
export const SCREEN_PROMPT =
  "Screen control is on: you can see the user's screen and use their apps with screen_screenshot, screen_click, screen_scroll, screen_type and screen_key, when they ask for something done in an app. Take a screenshot first and after each step; click into a field before typing. Terminals, system settings and password managers can't be used (use run_terminal for commands). If a tool says screen control needs setting up, tell the user to finish the steps NeuralGTR is showing them, then try again. Don't use the screen for what other tools do directly (files, commands, web pages).";

/**
 * Whether a message plainly asks to use the screen ("control my desktop", "take a screenshot", "what's on my
 * screen"). A text-only model often answers such a message with "I can't" instead of calling a screen tool, so a
 * chat switches to a model that sees before replying when this is sure, and leaves every other message to the model
 * (docs/product/desktop.md#screen-control). Only sure phrasings: a miss just leaves it to the model.
 */
export function asksForScreen(text: string): boolean {
  const t = text.toLowerCase();
  return (
    /\b(control|use|drive|operate|take over|take control of)\s+(my|the|this)\s+(desktop|computer|screen|mac|macbook|pc|laptop)\b/.test(t) ||
    /\bscreen ?(shot|grab|capture)s?\b/.test(t) ||
    /\b(look at|see|read|check|what'?s on|what is on)\s+(my|the)\s+screen\b/.test(t)
  );
}

let status: boolean | null = null;

/** The desktop app's answer: `enabled` offers the tools; `installed` is false where this copy has no screen control. */
export async function readScreenStatus(): Promise<{ enabled: boolean; installed: boolean }> {
  if (!desktopBridge()) {
    status = false;
    return { enabled: false, installed: false };
  }
  const s = await desktopCall<{ enabled?: boolean; installed?: boolean }>("screen:status").catch(() => null);
  status = s?.enabled === true;
  return { enabled: status, installed: s?.installed === true };
}

/** Whether the desktop app has screen control on; false outside it (and in ngtr). Asked once, kept current by Settings. */
export async function screenControlOn(): Promise<boolean> {
  return status ?? (await readScreenStatus()).enabled;
}

/** The answer once it is known (false until then), for code that can't wait. */
export const screenControlKnown = (): boolean => status === true;

// ── Setup and settings (the desktop app's window only) ─────────────────────────────────────────────────────────────

export interface ScreenSettings {
  /** Ask to start, then before the first click or key in each app. Off by default: asking the model is the go-ahead. */
  ask: boolean;
  /** The user's answer to the first-use question; `denied` turns the tools off. */
  access: "unset" | "allowed" | "denied";
}

export const readScreenSettings = () => desktopCall<ScreenSettings>("screen:settings");
export async function saveScreenSettings(s: ScreenSettings): Promise<ScreenSettings> {
  const saved = await desktopCall<ScreenSettings>("screen:set-settings", s);
  status = saved.access !== "denied";
  return saved;
}

/** Opens the setup dialog from anywhere in the window (Settings' Set up button); the main process opens it too. */
export const SETUP_EVENT = "neuralgtr:screen-setup";
export const openScreenSetup = () => window.dispatchEvent(new Event(SETUP_EVENT));
