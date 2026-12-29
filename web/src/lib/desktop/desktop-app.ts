"use client";

/**
 * Running inside NeuralGTR Desktop (docs/product/desktop.md#native-feel). The app's preload script exposes
 * `window.neuralgtrDesktop` and turns native menu items into `neuralgtr:<command>` window events.
 * `DESKTOP_SCRIPT` (inlined in the root layout) marks <html data-desktop="<platform>"> before first
 * paint, so the title bar and sidebar styles in globals.css never flash.
 */

import { useEffect, useSyncExternalStore } from "react";

export const DESKTOP_SCRIPT = `try{var d=window.neuralgtrDesktop;if(d&&typeof d.platform==="string")document.documentElement.setAttribute("data-desktop",d.platform)}catch(e){}`;

/** Commands the desktop app's menus and notifications send (desktop/src/menu.ts, local-catalog.ts). */
export type DesktopCommand = "new-chat" | "search" | "settings" | "toggle-sidebar" | "shortcuts" | "private-chat" | "code" | "about" | "local-models" | "browser-settings" | "close-tab" | "reopen-tab" | "next-tab" | "previous-tab";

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
