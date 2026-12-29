"use client";

import { useCallback, useEffect, useState } from "react";

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { applyTheme, loadCustomTheme, loadTheme, onTheme, saveCustomTheme, saveThemes, type CustomTheme, type Theme } from "@/lib/theme";

/**
 * The saved light/dark/system choice, and a theme on top of it when one is picked, ours or a plugin's (picking plain
 * light, dark or system clears it). Client-only (ChatApp renders after mount).
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(loadTheme);
  const [custom, setCustomState] = useState<CustomTheme | null>(loadCustomTheme);
  // Re-apply once mounted: also syncs the theme-color metas, which may be parsed after the head script.
  useEffect(() => applyTheme(theme, custom), [theme, custom]);
  // The desktop app's window: the system draws its buttons over the page (Windows, Linux), so they follow the theme.
  useEffect(() => {
    if (!desktopBridge()) return;
    const mode = custom ? custom.base : theme;
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const tell = () => void desktopCall("windows:look", { dark: mode === "system" ? system.matches : mode === "dark" }).catch(() => undefined);
    tell();
    if (mode !== "system") return;
    system.addEventListener("change", tell);
    return () => system.removeEventListener("change", tell);
  }, [theme, custom]);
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
      setCustomState(null);
      setThemeState(t);
      saveThemes(t, null);
    },
    [],
  );
  return { theme, setTheme, custom, setCustom };
}
