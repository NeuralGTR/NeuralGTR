"use client";

/**
 * Running inside NeuralGTR Desktop (docs/product/desktop.md#native-feel). The app's preload script exposes
 * `window.neuralgtrDesktop` and turns native menu items into `neuralgtr:<command>` window events.
 * The root layout marks the page for it before first paint (lib/desktop/desktop-script.ts).
 */

import { useEffect, useSyncExternalStore } from "react";

/** Commands the desktop app's menus and notifications send (desktop/src/menu.ts, local-catalog.ts). */
export type DesktopCommand = "new-chat" | "search" | "settings" | "toggle-sidebar" | "shortcuts" | "private-chat" | "code" | "about" | "local-models" | "browser-settings" | "new-tab" | "close-tab" | "reopen-tab" | "next-tab" | "previous-tab";

const noop = () => () => {};

/** True inside the desktop app (false on the server and in a browser). */
export function useIsDesktopApp(): boolean {
  return useSyncExternalStore(
    noop,
    () => document.documentElement.hasAttribute("data-desktop"),
    () => false,
  );
}

/** Runs `handlers[command]` when the desktop app's menu sends that command. */
export function useDesktopCommands(handlers: Partial<Record<DesktopCommand, () => void>>): void {
  useEffect(() => {
    const entries = Object.entries(handlers) as [DesktopCommand, () => void][];
    const listeners = entries.map(([name, fn]) => {
      const listener = () => fn();
      window.addEventListener(`neuralgtr:${name}`, listener);
      return () => window.removeEventListener(`neuralgtr:${name}`, listener);
    });
    return () => listeners.forEach((off) => off());
  }, [handlers]);
}
