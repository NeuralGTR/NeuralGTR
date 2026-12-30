/**
 * What the desktop app's windows and their pages say to each other (docs/product/desktop.md#windows; the main process's
 * side is desktop/src/windows.ts).
 */

export interface AppWindow {
  id: string;
  /** The main window has chats and Code; a Code window has sessions only. */
  kind: "main" | "code";
  /** The sessions open in it, as tabs. */
  tabs: string[];
  active: string | null;
}

/** What a page gets when it starts. */
export interface WindowStart {
  id: string;
  /** Its tabs from last time; null for a window that never had any. */
  tabs: string[] | null;
  active: string | null;
  windows: AppWindow[];
  /** Menu commands and sessions asked for while it was loading. */
  commands: string[];
  sessions: string[];
}

/** Menu commands a Code window answers itself; the rest go to the main window. */
const IN_CODE_WINDOW = new Set(["new-chat", "search", "toggle-sidebar", "new-tab", "close-tab", "reopen-tab", "next-tab", "previous-tab"]);

export const opensHere = (kind: AppWindow["kind"], command: string): boolean => kind === "main" || IN_CODE_WINDOW.has(command);
