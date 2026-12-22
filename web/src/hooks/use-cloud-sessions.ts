"use client";

import { useEffect, useState } from "react";

import type { RunInfo } from "@/lib/cloud/cloud-machine";
import type { CloudSessionState } from "@/lib/cloud/session-machine";
import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";

/** What the desktop app's main process says about cloud sessions (desktop/src/code/cloud.ts `cloudStatus`). */
export interface CloudStatus {
  /** Offered here: the app's setting, a sign-in, and the account's server with a provider. */
  offered: boolean;
  /** Why not: off in this version of the app, signed out, or not set up on the account's server. */
  reason?: "off" | "signedOut" | "server";
  provider: string | null;
  relay: boolean;
  minutes: number;
  sessions: Record<string, CloudSessionState>;
  /** Runs the account still has open that no session here holds: they can only be stopped. */
  open: RunInfo[];
}

const OFF: CloudStatus = { offered: false, provider: null, relay: false, minutes: 30, sessions: {}, open: [] };

/**
 * Cloud sessions in the desktop app (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): read once, again
 * after a sign-in changes, and kept current from the main process's `code:cloud-changed`. Off outside the desktop app.
 */
export function useCloudSessions(): { status: CloudStatus; refresh: () => void } {
  const [status, setStatus] = useState<CloudStatus>(OFF);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!desktopBridge()) return;
    let live = true;
    desktopCall<Partial<CloudStatus>>("code:cloud-status")
      .then((v) => live && setStatus(v.offered ? { ...OFF, ...v } : { ...OFF, reason: v.reason }))
      .catch(() => live && setStatus(OFF));
    return () => {
      live = false;
    };
  }, [tick]);
  useEffect(() => {
    const offs = [
      onDesktopEvent("code:cloud-changed", (d) => {
        const { session, state } = (d ?? {}) as { session?: string; state?: CloudSessionState | null };
        if (typeof session !== "string") return;
        setStatus((s) => {
          const sessions = { ...s.sessions };
          if (state) sessions[session] = state;
          else delete sessions[session];
          return { ...s, sessions };
        });
      }),
      onDesktopEvent("account:changed", () => setTick((t) => t + 1)),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  return { status, refresh: () => setTick((t) => t + 1) };
}
