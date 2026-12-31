"use client";

import { useCallback, useReducer, useRef, useState } from "react";

import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { FIRST_RUN_IDLE, firstRunBusy, firstRunTransition } from "@/lib/models/first-run-machine";
import { firstRunMissing, firstRunPick, runFirstRun, type LocalStatus } from "@/lib/models/local-models";

/** Set once the welcome has been closed on this device. */
export const WELCOME_KEY = "neuralgtr.welcome";
/** Set once the desktop app's "where should your chats run?" has been answered (its own key, so earlier installs see it once too). */
export const SETUP_KEY = "neuralgtr.setup";

/** The desktop app's welcome also asks where to run chats, under its own key. */
const welcomeKey = () => (desktopBridge() ? SETUP_KEY : WELCOME_KEY);

function loadWelcome(): boolean {
  try {
    return window.localStorage.getItem(welcomeKey()) === null;
  } catch {
    return false;
  }
}

/** Whether the welcome is open: until it is closed once on this device. */
export function useWelcome() {
  const [open, setOpen] = useState(loadWelcome);
  const close = useCallback(() => {
    setOpen(false);
    try {
      window.localStorage.setItem(welcomeKey(), "1");
    } catch {}
  }, []);
  return { open, close };
}

/**
 * **On this computer** in the desktop app's welcome (docs/product/desktop.md#first-run), for the dialog and for the native
 * app: the best model for this computer in one click. `setUp` answers whether a model runs now.
 */
export function useFirstRun(status: LocalStatus | null) {
  const [run, dispatch] = useReducer(firstRunTransition, FIRST_RUN_IDLE);
  const attempts = useRef(0);
  const pick = run.status === "working" ? run.pick : firstRunPick(status);
  const setUp = async (): Promise<boolean> => {
    if (!pick || firstRunBusy(run)) return false;
    const attempt = ++attempts.current;
    dispatch({ type: "start", attempt, pick });
    const r = await runFirstRun(pick);
    if (typeof r === "object") {
      dispatch({ type: "failed", attempt, error: r.error });
      return false;
    }
    dispatch({ type: "done", attempt });
    return r === "started";
  };
  return { run, pick, missing: pick ? null : firstRunMissing(status), setUp };
}
