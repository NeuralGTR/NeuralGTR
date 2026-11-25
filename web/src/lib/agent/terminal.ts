/**
 * The page side of the Code terminal (docs/product/desktop.md#terminal): one sandboxed shell per project, run by
 * the desktop app (desktop/src/code/terminal.ts). The user types into it in the Inspector's Terminal tab; the
 * agent reads it with `read_terminal`.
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
}

export interface TerminalEvent {
  project: string;
  added: string;
  busy: boolean;
  alive: boolean;
  cwd: string;
  code: number | null;
}

export const openTerminal = (project: string) => desktopCall<TerminalSnapshot>("code:terminal-open", { project });
export const terminalState = (project: string) => desktopCall<TerminalSnapshot | null>("code:terminal-state", { project });
export const sendTerminalLine = (project: string, line: string) => desktopCall<boolean>("code:terminal-input", { project, line });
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
 * bar) shown as its last version.
 */
export function cleanTerminalText(text: string): string {
  return text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, "")
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((l) => {
      const parts = l.split("\r").filter((p, i, a) => p || i === a.length - 1);
      return parts[parts.length - 1] ?? "";
    })
    .join("\n");
}
