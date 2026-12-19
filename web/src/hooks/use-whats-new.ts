"use client";

import { useCallback, useEffect, useState } from "react";

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { parseWhatsNew, type WhatsNew } from "@/lib/desktop/whats-new";

/**
 * What's new after the desktop app updated (docs/product/desktop.md#whats-new-after-an-update): asked once when the
 * window opens; `notes` is null in a browser, in an older app, and when there is nothing new. Closing it tells the main
 * process the running version was seen, so it shows once.
 */
export function useWhatsNew() {
  const [notes, setNotes] = useState<WhatsNew | null>(null);

  useEffect(() => {
    if (!desktopBridge()) return;
    let live = true;
    desktopCall<unknown>("updates:whats-new").then(
      (raw) => {
        if (live) setNotes(parseWhatsNew(raw));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  const close = useCallback(() => {
    setNotes(null);
    desktopCall("updates:whats-new-seen").catch(() => undefined);
  }, []);

  return { notes, close };
}
