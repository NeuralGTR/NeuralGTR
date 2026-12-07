"use client";

import { useEffect, useReducer } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { LIVE_OFF, parseLive, transition } from "@/lib/desktop/live-view";

/**
 * The live view of the app a model is using in the background (lib/desktop/live-view.ts), while `active` (a reply is
 * running here). Frames from before this reply started, or after it ended, are not shown.
 */
export function useAppLive(active: boolean) {
  const [view, dispatch] = useReducer(transition, LIVE_OFF);
  useEffect(() => {
    if (!active) return;
    dispatch({ type: "reset" });
    const off = onDesktopEvent("screen:live", (data) => {
      const e = parseLive(data);
      if (e) dispatch(e);
    });
    return () => {
      off();
      dispatch({ type: "reset" });
    };
  }, [active]);
  const show = () => {
    dispatch({ type: "show" });
    // The main process brings forward only the window the view shows now (screen:show-app).
    desktopCall("screen:show-app").catch(() => dispatch({ type: "show-failed" }));
  };
  return { view, toggle: () => dispatch({ type: "toggle" }), show };
}
