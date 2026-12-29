"use client";

import { useCallback, useEffect, useReducer } from "react";

import { analyticsOn, privacyControlOn, setAnalyticsChoice } from "@/lib/analytics/client";
import { choiceView, initialChoice, transition } from "@/lib/analytics/choice-machine";

/**
 * The analytics switch for this browser (docs/product/analytics.md#turning-it-off): on unless turned off here or by
 * Global Privacy Control, which the switch can't override. `onChange` hears a saved change (the app keeps it in its
 * synced settings, so the person's other devices follow).
 */
export function useAnalyticsChoice(onChange?: (on: boolean) => void) {
  const [state, dispatch] = useReducer(transition, true, (on) => initialChoice(on));
  const gpc = privacyControlOn();

  // The choice is only known in the browser (a cookie) or the desktop app's main process: read it after mounting.
  useEffect(() => {
    let live = true;
    void analyticsOn().then((on) => live && dispatch({ type: "external", on }));
    return () => {
      live = false;
    };
  }, []);

  const set = useCallback(
    (on: boolean) => {
      if (state.status === "saving" || on === state.on) return;
      const attempt = (state.status === "failed" ? state.attempt : 0) + 1;
      dispatch({ type: "toggle", on });
      void setAnalyticsChoice(on).then((ok) => {
        dispatch({ type: "saved", attempt, ok });
        if (ok) onChange?.(on);
      });
    },
    [state, onChange],
  );

  /** Bring this browser in line with a choice made on another device (the synced setting). */
  const follow = useCallback(
    (on: boolean) => {
      if (state.status !== "ready" || on === state.on) return;
      set(on);
    },
    [state, set],
  );

  return { ...choiceView(state), gpc, set, follow };
}
