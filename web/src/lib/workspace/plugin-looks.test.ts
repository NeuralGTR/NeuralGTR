import { beforeEach, expect, it, vi } from "vitest";

import type { PluginInfo } from "@/lib/agent/plugins";
import { builtInTheme } from "@/lib/built-in-themes";
import { loadCustomTheme, saveCustomTheme } from "@/lib/theme";

import { hexColor, onThemes, pluginLook, pluginTheme, takeThemes, themeViews } from "./plugin-looks";

const plugin = (approved: boolean, colors: Record<string, string>): PluginInfo => ({
  id: "dusk", scope: "user", name: "Dusk", dir: "/made-up/dusk", approved,
  adds: { hooks: [], themes: ["Dusk"], buttons: [], commands: [], panels: [] },
  ...(approved ? { themes: [{ id: "deep", name: "Deep dusk", base: "dark", colors }] } : {}),
});
const theirs = () => themeViews().filter((t) => t.name);

beforeEach(() => {
  const kept = new Map<string, string>();
  const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  saveCustomTheme(null);
  takeThemes([]);
});

it("gives every color a theme may have as hex", () => {
  const same: [string, string | null][] = [
    ["#abc", "#aabbcc"], ["#ABCD", "#aabbccdd"], ["#1b2c3d", "#1b2c3d"], ["#1b2c3d80", "#1b2c3d80"], ["#12345", null],
    ["rgb(255, 0, 128)", "#ff0080"], ["rgba(0 0 0 / 50%)", "#00000080"], ["rgb(100%, 0%, 0%)", "#ff0000"], ["rgb(300, 0, 0)", "#ff0000"],
    ["hsl(0, 100%, 50%)", "#ff0000"], ["hsl(120 100% 25%)", "#008000"], ["hsla(240, 100%, 50%, 0.5)", "#0000ff80"], ["hsl(0, 0%, 100%)", "#ffffff"],
    ["rgb(1, 2)", null], ["rgb(1..2, 3, 4)", null], ["red", null],
  ];
  for (const [color, hex] of same) expect([color, hexColor(color)]).toEqual([color, hex]);
});

it("offers the themes of turned-on plugins only", () => {
  takeThemes([plugin(false, {})]);
  expect(theirs()).toEqual([]);
  takeThemes([plugin(true, { background: "hsl(240, 20%, 10%)", accent: "#fa0" })]);
  expect(theirs()).toEqual([{ id: "dusk/deep", name: "Deep dusk", base: "dark", colors: { background: "#14141f", accent: "#ffaa00" } }]);
  expect(themeViews()).toBe(themeViews());
});

it("a theme in use follows its plugin, and goes when it is turned off", () => {
  takeThemes([plugin(true, { background: "#111111" })]);
  saveCustomTheme(pluginTheme("dusk/deep"));
  expect(pluginLook()).toBe("dusk/deep");
  const told = vi.fn();
  const off = onThemes(told);
  takeThemes([plugin(true, { background: "#222222" })]);
  expect(loadCustomTheme()?.colors.background).toBe("#222222");
  expect(told).toHaveBeenCalled();
  takeThemes([plugin(false, {})]);
  off();
  expect([pluginLook(), loadCustomTheme()]).toEqual([null, null]);
});

it("leaves one of ours alone", () => {
  saveCustomTheme(builtInTheme("forest"));
  takeThemes([]);
  expect(loadCustomTheme()?.key).toBe("neuralgtr:forest");
  expect(pluginLook()).toBeNull();
});
