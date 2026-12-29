import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { builtInTheme } from "./built-in-themes";
import { CUSTOM_THEME_KEY, loadCustomTheme, saveCustomTheme, saveThemes, THEME_KEY } from "./theme";

const saved = new Map<string, string>();
beforeEach(() => {
  saved.clear();
  vi.stubGlobal("window", { localStorage: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) } });
});
afterEach(() => vi.unstubAllGlobals());

it("reads one of our themes with this version's colors, not the copy saved when it was picked", () => {
  const midnight = builtInTheme("midnight")!;
  saveCustomTheme({ ...midnight, colors: { background: "#123456" } });
  expect(loadCustomTheme()).toEqual(midnight);
});

it("keeps a plugin's theme as saved, and drops ones it can't use", () => {
  const plugin = { key: "acme/night", name: "Night", base: "dark" as const, colors: { background: "#101018" } };
  saveThemes("light", plugin);
  expect(saved.get(THEME_KEY)).toBe("light");
  expect(loadCustomTheme()).toEqual(plugin);
  for (const bad of ["{", "null", '{"key":"neuralgtr:gone","base":"dark","colors":{}}', '{"key":"a/b","base":"neon","colors":{}}']) {
    saved.set(CUSTOM_THEME_KEY, bad);
    expect(loadCustomTheme()).toBeNull();
  }
});
