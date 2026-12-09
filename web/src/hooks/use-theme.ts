"use client";

import { useCallback, useEffect, useState } from "react";

import { applyTheme, loadCustomTheme, loadTheme, onTheme, saveCustomTheme, saveTheme, type CustomTheme, type Theme } from "@/lib/theme";

/**
 * The saved light/dark/system choice, and a plugin's theme on top of it when one is picked (picking a built-in one
 * clears it). Client-only (ChatApp renders after mount).
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(loadTheme);
  const [custom, setCustomState] = useState<CustomTheme | null>(loadCustomTheme);
  // Re-apply once mounted: also syncs the theme-color metas, which may be parsed after the head script.
  useEffect(() => applyTheme(theme, custom), [theme, custom]);
  // Chosen on another device (account sync, lib/sync/preferences.ts): follow it.
  useEffect(
    () =>
      onTheme(() => {
        setThemeState(loadTheme());
        setCustomState(loadCustomTheme());
      }),
    [],
  );
  const setCustom = useCallback((t: CustomTheme | null) => {
    setCustomState(t);
    saveCustomTheme(t);
  }, []);
  const setTheme = useCallback(
    (t: Theme) => {
      setCustom(null);
      setThemeState(t);
      saveTheme(t);
    },
    [setCustom],
  );
  return { theme, setTheme, custom, setCustom };
}
