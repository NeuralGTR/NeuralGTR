/**
 * The app's keyboard shortcuts (docs/product/web.md#keyboard-shortcuts): one list of what has a shortcut and its default
 * keys, the user's own keys on top, and which keys can't be used. Pages ask `shortcutFor(event)` what a key press does;
 * nothing else reads modifier keys for an app shortcut. Pure but for the store at the end.
 *
 * Keys are written `mod+shift+p`: `mod` is ⌘ on a Mac and Ctrl elsewhere, `ctrl` is the Mac's own Control key. A
 * character other than a letter is written as typed, without its Shift (`mod+?`), so it is the same on every keyboard.
 */

export interface Platform {
  mac: boolean;
  /** NeuralGTR Desktop: no browser around the page, but a menu bar with keys of its own. */
  desktop: boolean;
}

interface Shortcut {
  id: string;
  keys: string;
  /** More keys that work while the action has its default ones, unless something else uses them. */
  also?: readonly string[];
  /** Only in NeuralGTR Desktop. */
  desktop?: boolean;
}

export const SHORTCUTS = [
  { id: "newChat", keys: "mod+o", also: ["mod+shift+o"] },
  { id: "privateChat", keys: "mod+shift+p" },
  { id: "searchChats", keys: "mod+k" },
  { id: "sidebar", keys: "mod+b" },
  { id: "shortcuts", keys: "mod+/", also: ["mod+?"] },
  { id: "terminal", keys: "ctrl+`", desktop: true },
  { id: "nextTab", keys: "ctrl+tab", desktop: true },
  { id: "previousTab", keys: "ctrl+shift+tab", desktop: true },
  { id: "newTab", keys: "mod+t", desktop: true },
  { id: "closeTab", keys: "mod+w", desktop: true },
  { id: "reopenTab", keys: "mod+shift+t", desktop: true },
] as const satisfies readonly Shortcut[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

/** What the user changed: their keys for an action, or null where they took the shortcut away. */
export type OwnKeys = Partial<Record<ShortcutId, string | null>>;

const LIST: readonly (Shortcut & { id: ShortcutId })[] = SHORTCUTS;
const MODIFIERS = ["mod", "ctrl", "alt", "shift"] as const;
const NAMED = new Set(["enter", "escape", "tab", "space", "backspace", "delete", "insert", "home", "end", "pageup", "pagedown", "arrowup", "arrowdown", "arrowleft", "arrowright", ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);

/** What the list offers here: the desktop app's own actions only there. */
export const shortcutsFor = (p: Platform): readonly (Shortcut & { id: ShortcutId })[] => LIST.filter((s) => p.desktop || !s.desktop);

/** One spelling per combination: modifiers in order, and Ctrl as `mod` where that is what it is. Null for nonsense. */
export function normalize(combo: string, p: Platform): string | null {
  const parts = combo.endsWith("++") ? [...combo.slice(0, -2).split("+"), "+"] : combo.split("+");
  const key = parts.pop() ?? "";
  const mods = new Set(parts.map((m) => (m === "ctrl" && !p.mac ? "mod" : m)));
  if ([...mods].some((m) => !(MODIFIERS as readonly string[]).includes(m))) return null;
  if (!NAMED.has(key) && !(key.length === 1 && key === key.toLowerCase() && key.trim())) return null;
  return [...MODIFIERS.filter((m) => mods.has(m)), key].join("+");
}

export interface KeyPress {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * The combination a key press makes; null for a modifier alone, or with the Windows key, which is the system's. A letter
 * is the one the layout types, or, where the layout types none (Cyrillic, or ⌥ on a Mac), the one printed on the key.
 */
export function comboOf(e: KeyPress, p: Platform): string | null {
  if (e.metaKey && !p.mac) return null;
  let key = e.key === " " ? "space" : e.key.toLowerCase();
  const printed = /^Key([A-Z])$/.exec(e.code)?.[1].toLowerCase() ?? /^Digit(\d)$/.exec(e.code)?.[1];
  if (key === "dead") key = e.code === "Backquote" ? "`" : "";
  if (key.length === 1 && printed && (e.altKey || (key > "\x7f" && /[a-z]/.test(printed)))) key = printed;
  if (!NAMED.has(key) && key.length !== 1) return null;
  const typedWithShift = key.length === 1 && !/[a-z]/.test(key);
  const mods = [p.mac ? e.metaKey : e.ctrlKey, p.mac && e.ctrlKey, e.altKey, e.shiftKey && !typedWithShift];
  return [...MODIFIERS.filter((_, i) => mods[i]), key].join("+");
}

const RESERVED = {
  /** Writing: copy, undo, moving through text, sending. */
  editing: ["mod+a", "mod+c", "mod+v", "mod+shift+v", "mod+x", "mod+z", "mod+shift+z", "mod+y", "mod+enter", "mod+shift+enter", "mod+backspace", "mod+delete"],
  mac: [
    "mod+q", "mod+h", "mod+alt+h", "mod+m", "mod+tab", "mod+shift+tab", "mod+`", "mod+~", "mod+space", "mod+alt+space", "ctrl+space", "mod+ctrl+space", "mod+ctrl+q", "mod+ctrl+f",
    "mod+alt+escape", "mod+shift+q", "mod+alt+d", "ctrl+a", "ctrl+e", "ctrl+k", "ctrl+arrowup", "ctrl+arrowdown", "ctrl+arrowleft", "ctrl+arrowright",
    "mod+#", "mod+$", "mod+%", "mod+shift+3", "mod+shift+4", "mod+shift+5", "f11",
  ],
  other: ["mod+escape", "mod+shift+escape", "mod+alt+delete", "f10"],
  /** Zoom, in a browser and in the app's View menu. */
  view: ["mod+0", "mod+=", "mod++", "mod+-"],
  browser: [
    "mod+n", "mod+t", "mod+w", "mod+shift+n", "mod+shift+t", "mod+shift+w", "mod+l", "mod+f", "mod+g", "mod+shift+g", "mod+r", "mod+shift+r", "mod+,", "mod+p", "mod+s",
    "mod+tab", "mod+shift+tab", "ctrl+tab", "ctrl+shift+tab", "mod+pageup", "mod+pagedown", "mod+shift+i", "mod+shift+j", "mod+shift+c", "mod+alt+i", "mod+alt+j", "mod+alt+c", "mod+shift+delete",
    "f1", "f3", "f5", "f6", "f7", "f11", "f12", ...Array.from({ length: 9 }, (_, i) => `mod+${i + 1}`),
  ],
  /** The desktop app's menu (desktop/src/menu.ts). */
  menu: ["mod+n", "mod+shift+n", "mod+shift+c", "mod+,", "mod+w", "mod+shift+w", "f11"],
} as const;

const reserved = (p: Platform): Set<string> =>
  new Set([...RESERVED.editing, ...(p.mac ? RESERVED.mac : RESERVED.other), ...RESERVED.view, ...(p.desktop ? RESERVED.menu : RESERVED.browser)]);

/** Why keys can't be a shortcut: they would type or act on their own, or the system, the browser or the app's menu has them. */
export type Refusal = "needs-modifier" | "reserved";

export function refusal(id: ShortcutId, combo: string, p: Platform): Refusal | null {
  // An action's own default is always allowed back.
  if (combo === defaultKeys(id, p)) return null;
  const parts = combo === "+" || combo.endsWith("++") ? combo.slice(0, -1).split("+").filter(Boolean) : combo.split("+").slice(0, -1);
  const key = combo.endsWith("+") ? "+" : (combo.split("+").at(-1) ?? "");
  if (!parts.includes("mod") && !parts.includes("ctrl") && !/^f\d+$/.test(key)) return "needs-modifier";
  // Moving and selecting through text; and Ctrl+Alt is AltGr, which types characters on many keyboards.
  if (/^(arrow|home$|end$)/.test(key) || key === "escape" || key === "enter" || (!p.mac && parts.includes("mod") && parts.includes("alt") && key.length === 1)) return "reserved";
  return reserved(p).has(combo) ? "reserved" : null;
}

const defaultKeys = (id: ShortcutId, p: Platform): string => normalize(LIST.find((s) => s.id === id)!.keys, p)!;

/** The keys an action has now, or null for none. */
export const keysFor = (id: ShortcutId, own: OwnKeys, p: Platform): string | null => (own[id] === undefined ? defaultKeys(id, p) : own[id]);

/** The action that has these keys, `also` ones left out: what a new shortcut would take them from. */
export const usedBy = (combo: string, own: OwnKeys, p: Platform): ShortcutId | null => shortcutsFor(p).find((s) => keysFor(s.id, own, p) === combo)?.id ?? null;

/** What a key press does, or null. */
export function shortcutFor(e: KeyPress, own: OwnKeys, p: Platform): ShortcutId | null {
  const combo = comboOf(e, p);
  if (!combo) return null;
  return usedBy(combo, own, p) ?? shortcutsFor(p).find((s) => own[s.id] === undefined && s.also?.includes(combo))?.id ?? null;
}

/** Gives an action its keys (null takes them away), taking them from the action that had them. */
export function bind(own: OwnKeys, id: ShortcutId, combo: string | null, p: Platform): OwnKeys {
  const next = { ...own };
  const had = combo && usedBy(combo, own, p);
  if (had && had !== id) next[had] = null;
  if (combo === defaultKeys(id, p)) delete next[id];
  else next[id] = combo;
  return next;
}

/** Back to its default keys, or null when another action has them now. */
export function reset(own: OwnKeys, id: ShortcutId, p: Platform): OwnKeys | { usedBy: ShortcutId } {
  const by = usedBy(defaultKeys(id, p), own, p);
  if (by && by !== id) return { usedBy: by };
  return bind(own, id, defaultKeys(id, p), p);
}

/** Saved keys read back: unknown actions, keys that can't be used and a second use of the same keys are left out. */
export function parseOwnKeys(raw: string | null, p: Platform): OwnKeys {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const own: OwnKeys = {};
  const saved = v as Record<string, unknown>;
  for (const { id } of LIST) {
    const k = saved[id];
    if (k === null) own[id] = null;
    else if (typeof k === "string") {
      const combo = normalize(k, p);
      if (combo && !refusal(id, combo, p) && !Object.values(own).includes(combo)) own[id] = combo;
    }
  }
  // An untouched action whose default keys the user gave to another one has none.
  for (const { id } of LIST) if (own[id] === undefined && Object.values(own).includes(defaultKeys(id, p))) own[id] = null;
  return own;
}

/** The keys as they're shown, one per part: `["⌘", "⇧", "P"]`. `words` are the key names in the page's language. */
export function keyLabels(combo: string, p: Platform, words: Record<"shift" | "enter" | "esc" | "space", string>): string[] {
  const plus = combo.endsWith("++");
  const parts = plus ? [...combo.slice(0, -2).split("+"), "+"] : combo.split("+");
  const names: Record<string, string> = {
    mod: p.mac ? "⌘" : "Ctrl",
    ctrl: "⌃",
    alt: p.mac ? "⌥" : "Alt",
    shift: p.mac ? "⇧" : words.shift,
    enter: words.enter,
    escape: words.esc,
    space: words.space,
    tab: p.mac ? "⇥" : "Tab",
    backspace: p.mac ? "⌫" : "Backspace",
    delete: p.mac ? "⌦" : "Delete",
    pageup: "Page Up",
    pagedown: "Page Down",
  };
  return parts.map((x) => names[x] ?? x.toUpperCase());
}

// ---- the store ----

export const SHORTCUTS_KEY = "neuralgtr.shortcuts";
const listeners = new Set<() => void>();
const EMPTY = "{}";

/** The saved text, for `useSyncExternalStore`; kept on this device, since a Mac and a PC have different keys free. */
export function savedShortcuts(): string {
  try {
    return window.localStorage.getItem(SHORTCUTS_KEY) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

export function saveShortcuts(own: OwnKeys): void {
  try {
    if (Object.keys(own).length) window.localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(own));
    else window.localStorage.removeItem(SHORTCUTS_KEY);
  } catch {
    // Storage blocked: the defaults stay.
  }
  listeners.forEach((fn) => fn());
}

/** Called when the keys change, here or in another window or tab. */
export function onShortcuts(fn: () => void): () => void {
  const other = (e: StorageEvent) => (e.key === SHORTCUTS_KEY || e.key === null) && fn();
  listeners.add(fn);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", other);
  };
}
