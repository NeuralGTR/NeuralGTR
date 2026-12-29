"use client";

import { useCallback, useEffect, useState } from "react";

import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { parseUpdateView, type UpdateView } from "@/lib/desktop/update-status";

/**
 * The desktop app's updates for Settings → About (docs/product/desktop.md#updates). The lifecycle runs in the main
 * process (desktop/src/update-machine.ts); this only reflects it and asks it to check or restart. `view` is null in a
 * browser, and in an older app that doesn't answer.
 */
export function useDesktopUpdates() {
  const [view, setView] = useState<UpdateView | null>(null);
  /** A call the main process refused (the restart when nothing waits for it): shown under the row. */
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    if (!desktopBridge()) return;
    let live = true;
    const show = (raw: unknown) => {
      const v = parseUpdateView(raw);
      if (live && v) setView(v);
    };
    desktopCall<unknown>("updates:status").then(show, () => undefined);
    // A new state from the main process makes an earlier refusal out of date.
    const off = onDesktopEvent("updates:changed", (raw) => {
      if (live) setRefused(null);
      show(raw);
    });
    return () => {
      live = false;
      off();
    };
  }, []);

  const call = useCallback(async (channel: "updates:check" | "updates:restart") => {
    setRefused(null);
    try {
      const v = parseUpdateView(await desktopCall<unknown>(channel));
      if (v) setView(v);
    } catch (e) {
      setRefused(e instanceof Error ? e.message : String(e));
    }
  }, []);

  return { view, refused, check: () => call("updates:check"), restart: () => call("updates:restart") };
}
