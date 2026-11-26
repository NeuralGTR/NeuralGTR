"use client";

import { useSyncExternalStore } from "react";

import { readPolicy, type ManagedPolicy } from "@/lib/managed-policy";

import { desktopBridge, desktopCall } from "./desktop-bridge";

/**
 * The team's managed policy in the page (docs/product/desktop.md#managed-policy), asked of the desktop app once per
 * window: shown in Settings and Code, and used to leave out what it turns off. The main process enforces it either
 * way, so a page that hasn't loaded it yet only shows a control that will be refused.
 */

let policy: { value: ManagedPolicy | null; path: string } = { value: null, path: "" };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): void {
  if (loading || !desktopBridge()?.call) return;
  loading = desktopCall<{ policy: unknown; path: string }>("code:managed-policy").then(
    (r) => {
      policy = { value: readPolicy(r.policy), path: r.path };
      listeners.forEach((fn) => fn());
    },
    () => undefined, // an older desktop app without the call: no policy
  );
}

/** The policy now (null when there is none, outside the desktop app, or not loaded yet). */
export function currentPolicy(): ManagedPolicy | null {
  load();
  return policy.value;
}

const EMPTY = { value: null, path: "" };

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  load();
  return () => void listeners.delete(fn);
};

/** The policy and where its file is, for components; re-renders once it has loaded. */
export function useManagedPolicy(): { policy: ManagedPolicy | null; path: string } {
  const s = useSyncExternalStore(subscribe, () => policy, () => EMPTY);
  return { policy: s.value, path: s.path };
}
