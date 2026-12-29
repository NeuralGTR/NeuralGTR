"use client";

import { useEffect, useState } from "react";

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { tellDeviceKeys } from "@/lib/desktop/device-keys";

/**
 * Handing this app's data to the native app, as its window sees it (docs/product/desktop-core.md#from-the-electron-app). The main
 * process asks the user, opens the way and does the sending (desktop/src/handover/install.ts); this window only reads
 * its own storage when told to.
 */

export type GiveState =
  /** There is no new app to move to yet. */
  | { status: "off" }
  | { status: "idle" }
  | { status: "asking" }
  | { status: "open"; until: number }
  | { status: "giving"; items: number; of: number }
  | { status: "done" }
  /** On a Mac: the copy waits in a file until then. */
  | { status: "kept"; until: number }
  /** The page to download the new app was opened. */
  | { status: "install" }
  | { status: "failed"; why: "updating" | "refused" | "expired" | "cut" | "changed" | "version" | "full" | "other" };

/** Reads everything, one item at a time, for as long as it is wanted. */
async function readAll(): Promise<void> {
  const missed: unknown[] = [];
  try {
    const { planHandover, readHandover } = await import("@/lib/handover/read");
    const { nameOf } = await import("@/lib/handover/items");
    const plan = await planHandover();
    await desktopCall("give:plan", { items: Object.values(plan).reduce((a, b) => a + b, 0), chats: plan.chats });
    for await (const { kind, id, value } of readHandover((m) => missed.push(m))) {
      const name = nameOf(value);
      let json: string;
      try {
        json = JSON.stringify(value);
      } catch {
        // Longer than a string can be: a very long video.
        missed.push({ kind, name, why: "tooLarge" });
        continue;
      }
      if (!(await desktopCall<boolean>("give:item", { kind, id, name, json }))) return;
    }
    await desktopCall("give:read", { missed });
  } catch {
    await desktopCall("give:read", { missed, failed: true }).catch(() => undefined);
  }
}

/** Where it stands; null outside the desktop app, and until it answered. */
export function useHandover(): GiveState | null {
  const [state, setState] = useState<GiveState | null>(null);
  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge?.on) return;
    let on = true;
    const off = bridge.on("give:changed", (s) => setState(s as GiveState));
    desktopCall<GiveState>("give:state").then(
      (s) => on && setState(s),
      () => undefined,
    );
    return () => {
      on = false;
      off();
    };
  }, []);
  return state;
}

/** Answers the main process for as long as the window is open, also after Settings is closed. */
let listening = false;
export async function startHandover(): Promise<unknown> {
  if (!listening) {
    listening = true;
    desktopBridge()?.on?.("give:read", () => void readAll());
  }
  // Only their names go over, so the result can say which to type again; without them the copy still goes on.
  await tellDeviceKeys().catch(() => undefined);
  return desktopCall("give:start");
}
export const stopHandover = (): Promise<unknown> => desktopCall("give:stop");
/** Deletes the copy that waits. */
export const deleteHandedOver = (): Promise<unknown> => desktopCall("give:delete");
