"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether the app is showing its dark theme right now: the user's pick (data-theme on
 * <html>) or, with "system", the OS setting. For pieces that draw their own colours
 * (charts, diagram frames) without a prop from ChatApp.
 */
function subscribe(onChange: () => void) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  mq.addEventListener("change", onChange);
  return () => {
    mo.disconnect();
    mq.removeEventListener("change", onChange);
  };
}

function isDark() {
  const t = document.documentElement.dataset.theme;
  return t === "dark" || (t !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export const useIsDark = () => useSyncExternalStore(subscribe, isDark, () => false);
