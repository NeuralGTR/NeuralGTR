"use client";

import { useSyncExternalStore } from "react";

import { desktopBridge, desktopCall, onDesktopEvent } from "./desktop-bridge";
import type { AppWindow, WindowStart } from "./windows";

/**
 * This window among the desktop app's windows (docs/product/desktop.md#windows): what it starts with, and the others as
 * they open, close and change their tabs. The main process decides all of it (desktop/src/windows.ts).
 */

export interface MyWindow {
  id: string;
  windows: AppWindow[];
}

let start: Promise<WindowStart | null> | null = null;
let mine: MyWindow | null = null;
const listeners = new Set<() => void>();
const set = (next: MyWindow) => {
  mine = next;
  listeners.forEach((fn) => fn());
};

/** Asked once for the page: the window's tabs and what waited for it. Null outside the desktop app. */
export function windowStart(): Promise<WindowStart | null> {
  start ??= desktopBridge()
    ? desktopCall<WindowStart>("windows:ready").then(
        (s) => {
          set({ id: s.id, windows: s.windows });
          onDesktopEvent("windows:changed", (windows) => mine && set({ ...mine, windows: windows as AppWindow[] }));
          return s;
        },
        () => null,
      )
    : Promise.resolve(null);
  return start;
}

/** Tells the main process this window's tabs, and keeps them for a workspace made anew (back from another computer). */
export function saveTabs(tabs: string[], active: string | null): void {
  start = windowStart().then((s) => s && { ...s, tabs, active });
  void desktopCall("windows:tabs", { tabs, active }).catch(() => undefined);
}

export function useMyWindow(): MyWindow | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => mine,
    () => null,
  );
}

/** True in a window with Code sessions only. */
export const isCodeWindow = (): boolean => desktopBridge()?.window === "code";

/** Another window that has this session as a tab. */
export const windowWith = (session: string): AppWindow | undefined => mine?.windows.find((w) => w.id !== mine?.id && w.tabs.includes(session));

/** Asks the main window for something only it has: Settings, chats (a command of lib/desktop/desktop-app.ts). */
export const askMainWindow = (command?: string): void => void desktopCall("windows:main", { command }).catch(() => undefined);

export const closeWindow = (): void => void desktopCall("windows:close").catch(() => undefined);
