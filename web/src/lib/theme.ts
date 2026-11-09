export type Theme = "system" | "light" | "dark";

export const THEME_KEY = "neuralgtr.theme";

/** Browser toolbar colors; keep in sync with --background in globals.css. */
export const THEME_COLORS = { light: "#ffffff", dark: "#19191a" } as const;

/** Sets `data-theme` on <html>; "system" removes it so the CSS media query decides. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  // The theme-color metas are keyed on the OS scheme; point both at the chosen theme.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const scheme = theme === "system" ? (m.media.includes("dark") ? "dark" : "light") : theme;
    m.content = THEME_COLORS[scheme];
  });
}

export function loadTheme(): Theme {
  try {
    const t = window.localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: the theme still applies for this visit.
  }
}

/** Runs before first paint (inlined in the root layout) so a saved theme never flashes. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)}),c=${JSON.stringify(THEME_COLORS)};if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t);document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.content=c[t]})}}catch(e){}`;
