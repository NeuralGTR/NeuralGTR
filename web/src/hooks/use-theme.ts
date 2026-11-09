"use client";

import { useCallback, useEffect, useState } from "react";

import { applyTheme, loadTheme, saveTheme, type Theme } from "@/lib/theme";

/** The saved light/dark/system choice. Client-only (ChatApp renders after mount). */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(loadTheme);
  // Re-apply once mounted: also syncs the theme-color metas, which may be parsed after the head script.
  useEffect(() => applyTheme(theme), [theme]);
  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    saveTheme(t);
  }, []);
  return { theme, setTheme };
}
