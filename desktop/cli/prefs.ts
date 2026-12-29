/**
 * Your own settings for ngtr's full-screen interface (docs/product/code.md#themes-and-keybinds): `~/.neuralgtr/ngtr.json`
 * with the theme, a leader key and key bindings, and `~/.neuralgtr/themes/<name>.json` for themes of your own. Read and
 * checked here, at the door; what is wrong in them is said once and left out, never fatal.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { PALETTE_KEYS, type PaletteKey, type Theme } from "./tui.js";
import { translator } from "../src/i18n.js";
import { ngtrLocale, parseLanguage, type Language } from "./language.js";
import { LOCALES } from "@/messages/locales";

const say = translator("ngtr.prefs", ngtrLocale);

export const ngtrDir = () => path.join(os.homedir(), ".neuralgtr");
export const prefsFile = () => path.join(ngtrDir(), "ngtr.json");

// ---------- themes ----------

/** A theme: the base palette it starts from (dark or light) and the colours it changes. */
export interface ThemeDef {
  name: string;
  base: Theme;
  colors: Partial<Record<PaletteKey, string>>;
  description: string;
}

/** The built-in themes besides `auto` (follow the terminal), `dark` and `light`: stronger contrast for each. */
export const builtInThemes = (): ThemeDef[] => [
  { name: "dark", base: "dark", colors: {}, description: say("theAppSDarkPalette") },
  { name: "light", base: "light", colors: {}, description: say("theAppSLightPalette") },
  {
    name: "dark-contrast",
    base: "dark",
    description: say("darkWithBrighterTextAnd"),
    colors: { muted: "#d0d0d0", faint: "#9a9a9a", accent: "#ffffff", code: "#f0f0f0", panel: "#1f1f1f", panel2: "#3a3a3a", sel: "#4a4a4a", add: "#1f4d2e", del: "#5a2328" },
  },
  {
    name: "light-contrast",
    base: "light",
    description: say("lightWithDarkerTextAnd"),
    colors: { muted: "#333333", faint: "#6b6b6b", accent: "#000000", code: "#1a1a1a", panel: "#ececec", panel2: "#dcdcdc", sel: "#d0d0d0", add: "#c2efcc", del: "#fbcfcf" },
  },
];

const HEX = /^#[0-9a-f]{6}$/i;

/** A theme file's content checked: `{ "base": "dark" | "light", "colors": { "<key>": "#rrggbb" } }`. */
export function parseTheme(name: string, raw: unknown): { theme: ThemeDef | null; error?: string } {
  if (!raw || typeof raw !== "object") return { theme: null, error: say("themeNotAJsonObject", { name }) };
  const r = raw as { base?: unknown; colors?: unknown; description?: unknown };
  if (r.base !== "dark" && r.base !== "light") return { theme: null, error: say("themeBaseMustBeDark", { name }) };
  const colors: Partial<Record<PaletteKey, string>> = {};
  const bad: string[] = [];
  for (const [k, v] of Object.entries(r.colors && typeof r.colors === "object" ? r.colors : {})) {
    if ((PALETTE_KEYS as readonly string[]).includes(k) && typeof v === "string" && HEX.test(v)) colors[k as PaletteKey] = v;
    else bad.push(k);
  }
  return { theme: { name, base: r.base, colors, description: typeof r.description === "string" ? r.description.slice(0, 80) : say("yourTheme") }, ...(bad.length ? { error: say("themeLeftOutKeysAre", { name, value: bad.join(", "), value2: PALETTE_KEYS.join(", ") }) } : {}) };
}

/** The built-in themes and yours from `~/.neuralgtr/themes/*.json` (yours win on a name clash), with what was wrong. */
export function loadThemes(): { themes: ThemeDef[]; errors: string[] } {
  const dir = path.join(ngtrDir(), "themes");
  const mine: ThemeDef[] = [];
  const errors: string[] = [];
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith(".json")) : []) {
    const name = f.slice(0, -5);
    if (!/^[\w-]{1,40}$/.test(name)) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
    } catch {
      errors.push(say("themeNotValidJson", { name }));
      continue;
    }
    const r = parseTheme(name, raw);
    if (r.error) errors.push(r.error);
    if (r.theme) mine.push(r.theme);
  }
  return { themes: [...builtInThemes().filter((t) => !mine.some((m) => m.name === t.name)), ...mine], errors };
}

// ---------- keys ----------

/** What a key can do besides running a /command line. */
export const actions = () => ({
  palette: say("theCommandPalette"),
  editor: say("writeTheMessageInEditor"),
  "paste-image": say("attachTheClipboardSImage"),
  "next-mode": say("nextPermissionMode"),
  redraw: say("redrawTheScreen"),
  "scroll-up": say("scrollTheTranscriptUp"),
  "scroll-down": say("scrollTheTranscriptDown"),
  "tab-new": say("aNewTabWithA"),
  "tab-next": say("theNextTab"),
  "tab-prev": say("thePreviousTab"),
  "tab-close": say("closeThisTabTheSession"),
});
export type Action = keyof ReturnType<typeof actions>;

/** A binding's target: an action, or a line typed into the box and run (`/undo`, `/plan write tests`). */
export type Target = { action: Action } | { line: string };

/** A key as written in ngtr.json: `ctrl+x`, `alt+n`, `shift+tab`, `f2`, `n`, `?`. */
export interface KeySpec {
  name: string;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

const NAMED = new Set(["tab", "return", "enter", "escape", "space", "backspace", "delete", "up", "down", "left", "right", "home", "end", "pageup", "pagedown", ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);

export function parseKey(s: string): KeySpec | null {
  const parts = s.trim().toLowerCase().split("+");
  const name = parts.pop() ?? "";
  const mods = new Set(parts);
  if (![...mods].every((m) => ["ctrl", "alt", "meta", "shift"].includes(m))) return null;
  if (!(name.length === 1 || NAMED.has(name))) return null;
  return { name: name === "enter" ? "return" : name, ctrl: mods.has("ctrl"), meta: mods.has("alt") || mods.has("meta"), shift: mods.has("shift") };
}

/** A key press as readline gives it. */
export interface Press {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  sequence?: string;
}

export function matches(spec: KeySpec, k: Press, typed?: string): boolean {
  if (spec.name.length === 1 && !spec.ctrl && !spec.meta) return typed === spec.name || (k.name === spec.name && !k.ctrl && !k.meta && !!k.shift === spec.shift);
  return (k.name ?? "") === spec.name && !!k.ctrl === spec.ctrl && !!k.meta === spec.meta && !!k.shift === spec.shift;
}

export const keyLabel = (s: KeySpec) => [s.ctrl && "Ctrl", s.meta && "Alt", s.shift && "Shift", s.name.length === 1 ? s.name.toUpperCase() : s.name[0].toUpperCase() + s.name.slice(1)].filter(Boolean).join("+");

export interface Binding {
  /** After the leader key, or alone. */
  leader: boolean;
  key: KeySpec;
  target: Target;
  /** As written, for the help panel. */
  label: string;
}

/** Keys ngtr never lets go of: Ctrl+C always stops or quits, Enter sends, Esc closes. */
const RESERVED = ["ctrl+c", "return", "escape"];

/** The leader and bindings that apply when ngtr.json says nothing: the leader is Ctrl+X. */
export const DEFAULT_KEYS: Record<string, string> = {
  "leader n": "tab-new",
  "leader right": "tab-next",
  "leader left": "tab-prev",
  "leader w": "tab-close",
  "leader s": "/sessions",
  "leader m": "/model",
  "leader u": "/undo",
  "leader r": "/redo",
  "leader d": "/diff",
  "leader t": "/theme",
  "leader p": "palette",
  "leader e": "editor",
};

export interface Keymap {
  leader: KeySpec;
  bindings: Binding[];
}

/** The leader and bindings from ngtr.json's `leader` and `keys` on top of the defaults (`"leader x": null` removes one). */
export function parseKeymap(leaderRaw: unknown, keysRaw: unknown): { keymap: Keymap; errors: string[] } {
  const errors: string[] = [];
  let leader = parseKey("ctrl+x")!;
  if (leaderRaw !== undefined) {
    const l = typeof leaderRaw === "string" ? parseKey(leaderRaw) : null;
    if (!l || RESERVED.includes(typeof leaderRaw === "string" ? leaderRaw.toLowerCase() : "")) errors.push(say("leaderIsnTAKey", { value: JSON.stringify(leaderRaw) }));
    else leader = l;
  }
  const merged: Record<string, unknown> = { ...DEFAULT_KEYS, ...(keysRaw && typeof keysRaw === "object" ? (keysRaw as Record<string, unknown>) : {}) };
  if (keysRaw !== undefined && (!keysRaw || typeof keysRaw !== "object")) errors.push(say("keysMustBeAnObject"));
  const bindings: Binding[] = [];
  for (const [k, v] of Object.entries(merged)) {
    if (v === null) continue;
    const m = /^(leader\s+)?(.+)$/i.exec(k.trim())!;
    const key = parseKey(m[2]);
    const lead = !!m[1];
    if (!key) {
      errors.push(say("notAKeyWriteIt", { k }));
      continue;
    }
    if (!lead && RESERVED.includes(m[2].trim().toLowerCase())) {
      errors.push(say("ctrlCEnterAndEsc", { k }));
      continue;
    }
    // A plain letter or symbol alone would stop you typing it.
    if (!lead && key.name.length === 1 && !key.ctrl && !key.meta) {
      errors.push(say("aKeyYouTypeIn", { k, value: m[2].trim() }));
      continue;
    }
    const target: Target | null = typeof v !== "string" ? null : v.startsWith("/") || v.startsWith("!") ? { line: v.slice(0, 2000) } : v in actions() ? { action: v as Action } : null;
    if (!target) {
      errors.push(say("isNeitherACommandNor", { k, value: JSON.stringify(v), value2: Object.keys(actions()).join(", ") }));
      continue;
    }
    bindings.push({ leader: lead, key, target, label: `${lead ? `${keyLabel(leader)} ` : ""}${keyLabel(key)}` });
  }
  return { keymap: { leader, bindings }, errors };
}

/** The binding a key press runs: with the leader pressed just before, only leader bindings; else only plain ones. */
export function bindingFor(map: Keymap, afterLeader: boolean, k: Press, typed?: string): Binding | null {
  return map.bindings.find((b) => b.leader === afterLeader && matches(b.key, k, typed)) ?? null;
}

// ---------- the file ----------

export interface Prefs {
  /** A theme's name, or "auto" (follow the terminal's background). */
  theme: string;
  /** The interface's language, or "auto" (follow the terminal's). */
  language: Language;
  keymap: Keymap;
  /** The version whose What's new was last shown. */
  seenVersion: string | null;
  /** Copy ngtr's sessions to the account while signed in (cli/session-sync.ts); on unless set to false. */
  syncSessions: boolean;
  /** Signed in, list ngtr in the account so a browser can continue its sessions (cli/phones.ts); on unless false. */
  connectThroughAccount: boolean;
  errors: string[];
}

/** What to say about a language ngtr doesn't have (ngtr.json, `--language`, `/language`). */
export const languageError = () => say("languageIsOneOf", { value: ["auto", ...LOCALES].join(", ") });

function readPrefsFile(): { data: Record<string, unknown>; error?: string } {
  const f = prefsFile();
  if (!existsSync(f)) return { data: {} };
  try {
    const d: unknown = JSON.parse(readFileSync(f, "utf8"));
    return d && typeof d === "object" && !Array.isArray(d) ? { data: d as Record<string, unknown> } : { data: {}, error: say("notAJsonObject", { f }) };
  } catch {
    return { data: {}, error: say("notValidJsonSoIt", { f }) };
  }
}

export function loadPrefs(): Prefs {
  const { data, error } = readPrefsFile();
  const { keymap, errors } = parseKeymap(data.leader, data.keys);
  const language = data.language === undefined ? "auto" : parseLanguage(data.language);
  if (!language) errors.push(languageError());
  return {
    theme: typeof data.theme === "string" && /^[\w-]{1,40}$/.test(data.theme) ? data.theme : "auto",
    language: language ?? "auto",
    keymap,
    seenVersion: typeof data.seenVersion === "string" ? data.seenVersion : null,
    syncSessions: data.syncSessions !== false,
    connectThroughAccount: data.connectThroughAccount !== false,
    errors: [...(error ? [error] : []), ...errors],
  };
}

/** Changes some fields of ngtr.json and keeps the rest as you wrote it (a broken file is left alone). */
export function savePrefs(change: Record<string, unknown>): boolean {
  const { data, error } = readPrefsFile();
  if (error) return false;
  try {
    mkdirSync(ngtrDir(), { recursive: true });
    writeFileSync(prefsFile(), `${JSON.stringify({ ...data, ...change }, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}
