/**
 * The page side of the Code terminal (docs/product/code.md#terminal): one sandboxed shell per project, run by
 * the desktop app (desktop/src/code/terminal.ts), in the terminal service when it has one (a real terminal that
 * outlives the app). The user types into it in the Inspector's Terminal tab; the agent reads it with `read_terminal`.
 */

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";

export interface TerminalSnapshot {
  output: string;
  cwd: string;
  busy: boolean;
  alive: boolean;
  code: number | null;
  /** Whether the shell started with network on (a later change needs a restart). */
  network: boolean;
  /** A real terminal (the terminal service): the shell echoes what is typed and can run full-screen programs. */
  pty?: boolean;
  /** A full-screen program's screen, while one shows. */
  screen?: TerminalScreen | null;
}

export interface TerminalScreen {
  lines: string[];
  /** Row and column of the cursor. */
  cursor: [number, number];
  cols: number;
  rows: number;
}

export interface TerminalEvent {
  project: string;
  added: string;
  busy: boolean;
  alive: boolean;
  cwd: string;
  code: number | null;
  screen?: TerminalScreen | null;
}

export const openTerminal = (project: string) => desktopCall<TerminalSnapshot>("code:terminal-open", { project });
export const terminalState = (project: string) => desktopCall<TerminalSnapshot | null>("code:terminal-state", { project });
export const sendTerminalLine = (project: string, line: string) => desktopCall<boolean>("code:terminal-input", { project, line });
/** Keys as a terminal sends them (`terminalKeyBytes`), for a full-screen program. */
export const sendTerminalKeys = (project: string, data: string) => desktopCall<boolean>("code:terminal-keys", { project, data });
/** The panel's size in characters, so programs lay out for it. */
export const resizeTerminal = (project: string, cols: number, rows: number) => desktopCall<boolean>("code:terminal-resize", { project, cols, rows });
export const interruptTerminal = (project: string) => desktopCall<boolean>("code:terminal-interrupt", { project });
export const clearTerminal = (project: string) => desktopCall<boolean>("code:terminal-clear", { project });
export const closeTerminal = (project: string) => desktopCall<boolean>("code:terminal-close", { project });

/** Output and state changes of every project's terminal. */
export const onTerminal = (fn: (e: TerminalEvent) => void) =>
  onDesktopEvent("code:terminal", (d) => {
    if (d && typeof d === "object" && typeof (d as TerminalEvent).project === "string") fn(d as TerminalEvent);
  });

/** Keeps the last `max` characters, cut at a line start so the view never begins mid-line. */
export function trimOutput(text: string, max = 200_000): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const nl = cut.indexOf("\n");
  return nl >= 0 && nl < 2000 ? cut.slice(nl + 1) : cut;
}

/** Up/down history of typed commands: newest last, no repeats in a row, at most 200. */
export function pushHistory(list: readonly string[], line: string): string[] {
  const l = line.trim();
  if (!l || list[list.length - 1] === l) return [...list];
  return [...list, l].slice(-200);
}

/**
 * What the panel shows: colour and cursor escapes dropped, and a line redrawn with carriage returns (a progress
 * bar) shown as its last version. In a real terminal of `cols` columns a longer line goes on in the next row, and a
 * carriage return only goes back to the start of that row (how bash lets a long command go on).
 */
export function cleanTerminalText(text: string, cols = Infinity): string {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, "")
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((l) => {
      const parts = l.split("\r").filter((p, i, a) => p || i === a.length - 1);
      return parts.reduce((before, p) => fullRows(before, cols) + p, "");
    })
    .join("\n");
}

const NO_WIDTH = /^[\p{M}\u200b-\u200f\ufe00-\ufe0f]$/u;
const TWO_WIDE = /^(?:[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation})$/u;

/** The part of a line in rows that are full, before the row the cursor is in. */
function fullRows(line: string, cols: number): string {
  let [end, at, wide] = [0, 0, 0];
  for (const c of line) {
    const n = NO_WIDTH.test(c) ? 0 : TWO_WIDE.test(c) ? 2 : 1;
    if (wide + n > cols) [end, wide] = [at, 0];
    wide += n;
    at += c.length;
  }
  return line.slice(0, end);
}

/** Shown folder: from the project's own folder name on ("app/src"), else the full path. */
export function shortCwd(cwd: string, root: string): string {
  const base = root.replace(/\/+$/, "").split("/").pop() ?? "";
  if (!base) return cwd;
  if (cwd.endsWith(`/${base}`)) return base;
  const at = cwd.lastIndexOf(`/${base}/`);
  return at >= 0 ? cwd.slice(at + 1) : cwd;
}

const ARROWS: Record<string, string> = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F" };
const NAMED: Record<string, string> = {
  Enter: "\r",
  Backspace: "\x7f",
  Tab: "\t",
  Escape: "\x1b",
  Delete: "\x1b[3~",
  PageUp: "\x1b[5~",
  PageDown: "\x1b[6~",
  Insert: "\x1b[2~",
};

/**
 * What a key press sends to a full-screen program, as an xterm does: the character, Ctrl+letter as its control
 * code, Alt as an ESC before it, arrows and named keys as their sequences. Null for keys the panel leaves to the
 * page (Cmd shortcuts, lone modifiers).
 */
export function terminalKeyBytes(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey?: boolean }): string | null {
  if (e.metaKey) return null;
  const alt = e.altKey ? "\x1b" : "";
  if (e.key === "Tab" && e.shiftKey) return "\x1b[Z";
  if (ARROWS[e.key]) return `${alt}\x1b[${ARROWS[e.key]}`;
  if (NAMED[e.key]) return alt + NAMED[e.key];
  if (/^F([1-9]|1[0-2])$/.test(e.key)) {
    const n = Number(e.key.slice(1));
    return n <= 4 ? `\x1bO${"PQRS"[n - 1]}` : `\x1b[${[15, 17, 18, 19, 20, 21, 23, 24][n - 5]}~`;
  }
  if ([...e.key].length !== 1) return null;
  if (e.ctrlKey) {
    const c = e.key.toUpperCase().charCodeAt(0);
    if (c >= 64 && c <= 95) return alt + String.fromCharCode(c - 64);
    if (e.key === " ") return "\x00";
    return null;
  }
  return alt + e.key;
}

/** How many characters fit in a box, from one character's measured size. */
export function terminalSize(width: number, height: number, charWidth: number, lineHeight: number): { cols: number; rows: number } {
  return {
    cols: Math.max(20, Math.min(500, Math.floor(width / Math.max(1, charWidth)))),
    rows: Math.max(5, Math.min(200, Math.floor(height / Math.max(1, lineHeight)))),
  };
}
