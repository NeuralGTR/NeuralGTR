export type Theme = "system" | "light" | "dark";

export const THEME_KEY = "neuralgtr.theme";

/** Browser toolbar colors; keep in sync with --backdrop in globals.css. */
export const THEME_COLORS = { light: "#ffffff", dark: "#212121" } as const;

/** A plugin's theme (docs/product/desktop.md#plugins): a built-in base and the color tokens it changes. */
export interface CustomTheme {
  /** `<plugin id>/<theme id>`. */
  key: string;
  name: string;
  base: "light" | "dark";
  colors: Record<string, string>;
}

export const CUSTOM_THEME_KEY = "neuralgtr.customTheme";

/** The color tokens a theme may set (globals.css); checked again before paint, since it comes from storage. */
const TOKEN = /^[a-z][a-z-]{0,30}$/;
const COLOR = /^(#[0-9a-fA-F]{3,8}|(rgb|hsl)a?\(\s*[\d.%\s,/]+\))$/;

/**
 * Sets `data-theme` on <html>; "system" removes it so the CSS media query decides. A plugin's theme uses its base and
 * sets its colors on <html>; without one, colors an earlier one set are removed.
 */
export function applyTheme(theme: Theme, custom: CustomTheme | null = null): void {
  const root = document.documentElement;
  const mode = custom ? custom.base : theme;
  if (mode === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
  for (const name of [...root.style].filter((n) => n.startsWith("--"))) root.style.removeProperty(name);
  if (custom) for (const [k, v] of Object.entries(custom.colors)) if (TOKEN.test(k) && COLOR.test(v)) root.style.setProperty(`--${k}`, v);
  // The theme-color metas are keyed on the OS scheme; point both at the chosen theme.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const scheme = mode === "system" ? (m.media.includes("dark") ? "dark" : "light") : mode;
    m.content = custom?.colors.backdrop ?? custom?.colors.background ?? THEME_COLORS[scheme];
  });
}

export function loadCustomTheme(): CustomTheme | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(CUSTOM_THEME_KEY) ?? "null") as CustomTheme | null;
    return v && typeof v.key === "string" && (v.base === "light" || v.base === "dark") && v.colors && typeof v.colors === "object" ? v : null;
  } catch {
    return null;
  }
}

export function saveCustomTheme(t: CustomTheme | null): void {
  try {
    if (t) window.localStorage.setItem(CUSTOM_THEME_KEY, JSON.stringify(t));
    else window.localStorage.removeItem(CUSTOM_THEME_KEY);
  } catch {
    // Storage blocked: the theme still applies for this visit.
  }
}

export function loadTheme(): Theme {
  try {
    const t = window.localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

const listeners = new Set<() => void>();

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: the theme still applies for this visit.
  }
  listeners.forEach((fn) => fn());
}

/** Called when the saved theme changes (here, or from another device through account sync). */
export function onTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Runs before first paint (inlined in the root layout) so a saved theme (or a plugin's) never flashes. */
export const THEME_SCRIPT = `try{var r=document.documentElement,t=localStorage.getItem(${JSON.stringify(THEME_KEY)}),c=${JSON.stringify(THEME_COLORS)},p=JSON.parse(localStorage.getItem(${JSON.stringify(CUSTOM_THEME_KEY)})||"null");if(p&&(p.base==="light"||p.base==="dark")&&p.colors){r.setAttribute("data-theme",p.base);for(var k in p.colors){if(${TOKEN}.test(k)&&${COLOR}.test(p.colors[k]))r.style.setProperty("--"+k,p.colors[k])}}else if(t==="light"||t==="dark"){r.setAttribute("data-theme",t);document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.content=c[t]})}}catch(e){}`;
