/** The plugins' themes for a client that draws itself, and which one is in use (docs/product/desktop-core.md#settings). */

import type { PluginInfo } from "@/lib/agent/plugins";
import { BUILT_IN_THEMES, builtInId } from "@/lib/built-in-themes";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { currentTheme, themesOf } from "@/lib/desktop/plugin-themes";
import { loadCustomTheme, onTheme, saveCustomTheme, type CustomTheme } from "@/lib/theme";

import type { ThemeView } from "./protocol";

/** `#rrggbb`, or `#rrggbbaa` for one that is clear, of any color a plugin's theme may have (`COLOR` in lib/theme.ts); null for none. */
export function hexColor(color: string): string | null {
  const pair = (n: number) => Math.round(Math.min(Math.max(n, 0), 255)).toString(16).padStart(2, "0");
  const digits = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (digits) {
    if (digits.length === 6 || digits.length === 8) return `#${digits.toLowerCase()}`;
    return digits.length < 5 ? `#${[...digits.toLowerCase()].map((d) => d + d).join("")}` : null;
  }
  const [, kind, inside] = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(color) ?? [];
  const parts = inside?.split(/[\s,/]+/).filter(Boolean) ?? [];
  if (parts.length < 3 || parts.length > 4) return null;
  /** A number, or a share of `whole`. */
  const n = (s: string, whole: number) => (s.endsWith("%") ? (Number(s.slice(0, -1)) / 100) * whole : Number(s));
  let rgb: number[];
  if (kind === "rgb") rgb = parts.slice(0, 3).map((s) => n(s, 255));
  else {
    const [h, s, l] = [Number(parts[0]), n(parts[1], 100) / 100, n(parts[2], 100) / 100];
    const at = (k: number) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(((k + h / 30) % 12) - 3, 9 - ((k + h / 30) % 12), 1));
    rgb = [at(0), at(8), at(4)].map((x) => x * 255);
  }
  const alpha = parts[3] === undefined ? 1 : n(parts[3], 1);
  if (![...rgb, alpha].every(Number.isFinite)) return null;
  return `#${rgb.map(pair).join("")}${alpha < 1 ? pair(alpha * 255) : ""}`;
}

const viewOf = (t: CustomTheme): ThemeView => ({
  id: t.key,
  name: t.name,
  base: t.base,
  colors: Object.fromEntries(Object.entries(t.colors).flatMap(([k, v]) => (hexColor(v) ? [[k, hexColor(v)!]] : []))),
});
const OURS: ThemeView[] = BUILT_IN_THEMES.map((t) => ({ id: builtInId(t)!, base: t.base, colors: t.colors }));

/** Null until the plugins are known. */
let themes: CustomTheme[] | null = null;
let views: { of: string; all: ThemeView[] } = { of: "[]", all: OURS };
const listeners = new Set<() => void>();

const inUse = () => {
  const t = loadCustomTheme();
  return t && !builtInId(t) ? t : null;
};

/** The key of the plugin's theme in use, if it is one. */
export const pluginLook = (): string | null => inUse()?.key ?? null;
export const pluginTheme = (key: string): CustomTheme | null => themes?.find((t) => t.key === key) ?? null;

/** Every theme on offer, ours first; the same list while nothing changed. Before the plugins are known, the one in use is there already. */
export function themeViews(): ThemeView[] {
  const theirs = themes ?? [inUse()].filter((t) => t !== null);
  const of = JSON.stringify(theirs);
  if (views.of !== of) views = { of, all: [...OURS, ...theirs.map(viewOf)] };
  return views.all;
}

export function onThemes(fn: () => void): () => void {
  listeners.add(fn);
  const off = onTheme(fn);
  return () => {
    listeners.delete(fn);
    off();
  };
}

/** The plugins as they are now: a theme in use follows its plugin, and goes with it. */
export function takeThemes(plugins: readonly PluginInfo[]): void {
  themes = themesOf(plugins);
  const chosen = loadCustomTheme();
  const now = currentTheme(chosen, themes);
  if (now !== chosen) saveCustomTheme(now);
  listeners.forEach((fn) => fn());
}

/** Asks which plugins there are; a host without any keeps things as they are. */
export const readThemes = () => desktopCall<{ plugins: PluginInfo[] }>("code:plugins", { ask: false }).then((r) => takeThemes(r.plugins), () => {});
