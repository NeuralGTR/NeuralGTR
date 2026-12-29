"use client";

import { useEffect, useState } from "react";

import { BUILD_ID, fetchServedBuild, isStale, VERSION_CHECK_MS } from "@/lib/app-version";

/**
 * Whether a newer build of the app is being served than the one this tab runs
 * (lib/app-version.ts). Checks every few minutes and when the tab comes back into view; off in
 * development, where the dev server reloads code by itself.
 */
export function useUpdateCheck(): boolean {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !BUILD_ID || stale) return;
    let cancelled = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const served = await fetchServedBuild();
      if (!cancelled && isStale(BUILD_ID, served)) setStale(true);
    };
    const timer = window.setInterval(() => void check(), VERSION_CHECK_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [stale]);
  return stale;
}
