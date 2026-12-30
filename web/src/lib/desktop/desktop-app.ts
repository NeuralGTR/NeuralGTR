"use client";

/**
 * Running inside NeuralGTR Desktop (docs/product/desktop-core.md#the-window). The app's preload script exposes
 * `window.neuralgtrDesktop` and turns native menu items into `neuralgtr:<command>` window events.
 * The root layout marks the page for it before first paint (lib/desktop/desktop-script.ts).
 */

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** True inside the desktop app (false on the server and in a browser). */
export function useIsDesktopApp(): boolean {
  return useSyncExternalStore(
    noop,
    () => document.documentElement.hasAttribute("data-desktop"),
    () => false,
  );
}
