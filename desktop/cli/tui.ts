/**
 * `ngtr`'s full-screen interface (docs/product/code.md#the-full-screen-interface), the pure part: the line
 * editor (a state and a `transition` over key events), and `frame`, which draws a whole screen from the session's
 * items, the editor and what is open over it (a question, the / menu, a panel). tui-app.ts reads the keys and writes
 * the frame; nothing here touches the terminal.
 */

import type { AgentItem, Todo } from "@/lib/agent/loop";
import type { WaitStage } from "@/lib/chat/wait-status";
import { alsoDoes, proposedChanges, wouldRun } from "@/lib/agent/question";
import type { Mode } from "@/lib/agent/tools";
import { mixedReturns, visible, visibleLine } from "@/lib/agent/visible";

import { fileTree, type DiffView } from "./diffview.js";
import { inlineMath, latexText, mermaidText } from "./textart.js";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.tui", ngtrLocale);

// ---------- the line editor ----------

export interface Editor {
  text: string;
  /** Cursor position in `text` (code units). */
  cursor: number;
  /** Messages sent before, newest last; `browse` is where ↑ ↓ are in it (null: editing a new one). */
  history: string[];
  browse: number | null;
  /** What was typed before ↑ started browsing, given back after the newest. */
  draft: string;
}

export const emptyEditor = (history: string[] = []): Editor => ({ text: "", cursor: 0, history, browse: null, draft: "" });

/** A key as Node's readline reports it (`emitKeypressEvents`): the text typed and the key's name with its modifiers. */
export interface Key {
  name?: string;
  sequence?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  /** The escape code readline parsed, e.g. `[<` at the start of a mouse report. */
  code?: string;
}

/**
 * The full screen ngtr draws on, turned on and off as a whole: the alternate screen, focus reports (1004), bracketed
 * paste (2004), and mouse reports in SGR form (1000 + 1006) so the wheel scrolls the transcript instead of the
 * terminal's own scrollback (which shows the shell from before ngtr started). With mouse reports on, the terminal's
 * own text selection takes a modifier: Fn-drag in Terminal.app, Option-drag in iTerm2, Shift-drag in most others.
 */
export const SCREEN_ON = "\x1b[?1049h\x1b[?1004h\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[H\x1b[2J";
export const SCREEN_OFF = "\x1b[?1006l\x1b[?1000l\x1b[?2004l\x1b[?1004l\x1b[?25h\x1b[?1049l";

/**
 * One keypress of an SGR mouse report (`ESC [ < button ; col ; row M|m`), which readline hands over as `[<` and then
 * one key per character. `pending` is the report read so far (null outside one). Every key of a report is consumed;
 * a finished report is a wheel turn (`up` / `down`) or nothing (clicks, moves and sideways wheels are ignored). A key
 * that can't belong to a report ends it and is not consumed.
 */
export function readMouse(pending: string | null, key: Key): { pending: string | null; consumed: boolean; wheel: "up" | "down" | null } {
  if (key.code === "[<") return { pending: "", consumed: true, wheel: null };
  if (pending === null) return { pending: null, consumed: false, wheel: null };
  const ch = key.sequence ?? "";
  if (/^[0-9;]$/.test(ch)) return { pending: pending + ch, consumed: true, wheel: null };
  if (ch !== "M" && ch !== "m") return { pending: null, consumed: false, wheel: null };
  // Bits 4, 8 and 16 are Shift, Alt and Ctrl; 64 and 65 are the wheel turned up and down.
  const button = Number(pending.split(";")[0]) & ~(4 | 8 | 16);
  return { pending: null, consumed: true, wheel: button === 64 ? "up" : button === 65 ? "down" : null };
}

const wordLeft = (t: string, i: number) => {
  let j = i;
  while (j > 0 && /\s/.test(t[j - 1])) j--;
  while (j > 0 && !/\s/.test(t[j - 1])) j--;
  return j;
};
const wordRight = (t: string, i: number) => {
  let j = i;
  while (j < t.length && /\s/.test(t[j])) j++;
  while (j < t.length && !/\s/.test(t[j])) j++;
  return j;
};

/** One key in the editor. Enter, Escape and Ctrl+C/D are the driver's: they come back unchanged. */
export function edit(e: Editor, key: Key, typed?: string): Editor {
  const { text, cursor } = e;
  const put = (t: string, c: number): Editor => ({ ...e, text: t, cursor: c, browse: null });
  if (key.ctrl) {
    switch (key.name) {
      case "a":
        return { ...e, cursor: 0 };
      case "e":
        return { ...e, cursor: text.length };
      case "u":
        return put(text.slice(cursor), 0);
      case "k":
        return put(text.slice(0, cursor), cursor);
      case "w": {
        const j = wordLeft(text, cursor);
        return put(text.slice(0, j) + text.slice(cursor), j);
      }
      case "left":
        return { ...e, cursor: wordLeft(text, cursor) };
      case "right":
        return { ...e, cursor: wordRight(text, cursor) };
    }
    return e;
  }
  switch (key.name) {
    case "left":
      return { ...e, cursor: key.meta ? wordLeft(text, cursor) : Math.max(0, cursor - 1) };
    case "right":
      return { ...e, cursor: key.meta ? wordRight(text, cursor) : Math.min(text.length, cursor + 1) };
    case "home":
      return { ...e, cursor: 0 };
    case "end":
      return { ...e, cursor: text.length };
    case "backspace":
      if (key.meta) {
        const j = wordLeft(text, cursor);
        return put(text.slice(0, j) + text.slice(cursor), j);
      }
      return cursor ? put(text.slice(0, cursor - 1) + text.slice(cursor), cursor - 1) : e;
    case "delete":
      return cursor < text.length ? put(text.slice(0, cursor) + text.slice(cursor + 1), cursor) : e;
    case "up": {
      if (!e.history.length) return e;
      const at = e.browse === null ? e.history.length - 1 : Math.max(0, e.browse - 1);
      const t = e.history[at];
      return { ...e, text: t, cursor: t.length, browse: at, draft: e.browse === null ? text : e.draft };
    }
    case "down": {
      if (e.browse === null) return e;
      const at = e.browse + 1;
      const t = at >= e.history.length ? e.draft : e.history[at];
      return { ...e, text: t, cursor: t.length, browse: at >= e.history.length ? null : at };
    }
  }
  // Typed text, a paste too: control characters dropped, line breaks kept as spaces (one message is one line here).
  // eslint-disable-next-line no-control-regex -- removing terminal control characters
  const clean = (typed ?? "").replace(/\r?\n|\r/g, " ").replace(/[\x00-\x1f\x7f]/g, "");
  return clean ? put(text.slice(0, cursor) + clean + text.slice(cursor), cursor + clean.length) : e;
}

/** After Enter: the message to send (trimmed), and a fresh editor with it in the history. */
export function submit(e: Editor): { text: string; editor: Editor } {
  const text = e.text.trim();
  const history = text && e.history.at(-1) !== text ? [...e.history, text].slice(-200) : e.history;
  return { text, editor: emptyEditor(history) };
}

/** The editor set to a text, the cursor at its end (a / menu pick). */
export const setText = (e: Editor, text: string): Editor => ({ ...e, text, cursor: text.length, browse: null });

// ---------- measuring and wrapping ----------

/** How wide a character shows: 2 for wide East Asian characters and most emoji, 0 for combining marks, else 1. */
export function charWidth(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c < 32 || (c >= 0x7f && c < 0xa0)) return 0;
  if ((c >= 0x300 && c <= 0x36f) || (c >= 0x200b && c <= 0x200f) || c === 0xfe0f) return 0;
  if (
    (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0xa4cf) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe4f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) ||
    (c >= 0x1f300 && c <= 0x1faff) ||
    (c >= 0x20000 && c <= 0x3fffd)
  )
    return 2;
  return 1;
}

export const textWidth = (s: string) => [...s].reduce((n, ch) => n + charWidth(ch), 0);

/** Cuts text into lines of exactly `width` columns (the input box: the cursor has to land where the text is). */
export function hardWrap(text: string, width: number): string[] {
  const w = Math.max(1, width);
  const out: string[] = [""];
  let lw = 0;
  for (const ch of text) {
    // A line break in the text (from a paste or $EDITOR) starts a new line.
    if (ch === "\n") {
      out.push("");
      lw = 0;
      continue;
    }
    const cw = charWidth(ch);
    if (lw + cw > w) {
      out.push("");
      lw = 0;
    }
    out[out.length - 1] += ch;
    lw += cw;
  }
  return out;
}

// eslint-disable-next-line no-control-regex -- colour and cursor escapes from tools
const ESCAPES = /(?:\x1b\[|\x9b)[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
/** What moves the cursor, changes how the terminal writes, or turns the writing direction round. */
// eslint-disable-next-line no-control-regex -- the same
const CONTROLS = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const clean = (s: string) => s.replace(ESCAPES, "").replace(/\t/g, "  ").replace(CONTROLS, (c) => (c === "\n" ? c : ""));

/** Wraps text to `width` columns, at spaces where it can; tabs become two spaces. */
export function wrap(text: string, width: number): string[] {
  return clean(text)
    .split("\n")
    .flatMap((raw) => wrapSegs([{ text: raw }], width).map(plainText));
}

// ---------- colour ----------

/** The terminal's background: the palette is picked to match it (`pickTheme`). */
export type Theme = "dark" | "light";
/** How many colours the terminal shows: none (NO_COLOR, dumb), the 256-colour table, or 24-bit. */
export type Depth = "none" | "256" | "truecolor";
export interface Colors {
  depth: Depth;
  theme: Theme;
  /** A theme's own colours over the base palette (cli/prefs.ts). */
  palette?: Partial<Record<PaletteKey, string>>;
}

/** The colour depth from the environment: NO_COLOR or a dumb terminal turns colour off; COLORTERM says 24-bit. */
export function colorDepth(env: Record<string, string | undefined>): Depth {
  if (env.NO_COLOR || env.TERM === "dumb") return "none";
  return /^(truecolor|24bit)$/i.test(env.COLORTERM ?? "") ? "truecolor" : "256";
}

/** The theme from a terminal's answer to OSC 11 (`ESC ] 11 ; rgb:RRRR/GGGG/BBBB`), or null when it isn't one. */
export function backgroundTheme(reply: string): Theme | null {
  const m = /\]11;rgba?:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})/i.exec(reply);
  if (!m) return null;
  const [r, g, b] = m.slice(1, 4).map((h) => parseInt(h, 16) / (16 ** h.length - 1));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? "light" : "dark";
}

/** NGTR_THEME=dark|light wins; then the terminal's answer; dark when it gave none. */
export function pickTheme(env: Record<string, string | undefined>, reply: string | null): Theme {
  const t = env.NGTR_THEME?.toLowerCase();
  if (t === "dark" || t === "light") return t;
  return (reply && backgroundTheme(reply)) || "dark";
}

/**
 * The colours to draw with: a named theme (NGTR_THEME, else ngtr.json's `theme`) gives its base and colours; `auto`
 * (or a name that isn't a theme) follows the terminal's background.
 */
export function themeColors(depth: Depth, env: Record<string, string | undefined>, saved: string, themes: readonly { name: string; base: Theme; colors: Partial<Record<PaletteKey, string>> }[], reply: string | null): Colors {
  const name = env.NGTR_THEME?.toLowerCase() || saved;
  const t = themes.find((x) => x.name === name);
  if (t) return { depth, theme: t.base, ...(Object.keys(t.colors).length ? { palette: t.colors } : {}) };
  return { depth, theme: pickTheme({}, reply) };
}

/** A line's background: a raised panel, a second step for panels on panels and code, a diff's added or removed line, the menu's selection. */
export type Bg = "panel" | "panel2" | "add" | "del" | "sel";
type Ink = "muted" | "faint" | "accent" | "ok" | "error" | "warn" | "code" | "onColor" | Mode;
/** The colours a theme file may set (docs/product/code.md#themes-and-keybinds). */
export type PaletteKey = Ink | Bg;
export const PALETTE_KEYS: readonly PaletteKey[] = ["muted", "faint", "accent", "ok", "error", "warn", "code", "onColor", "ask", "auto-edit", "full-auto", "plan", "panel", "panel2", "add", "del", "sel"];

/**
 * NeuralGTR's terminal palette, one per background: the app's own tokens (web/src/app/globals.css: neutral greys, black
 * and white, no colour accent), so `ngtr` looks like the app. Colour only where it means something: green and red
 * diff lines, ok, errors, warnings (questions, Auto-edit) and Full auto in the app's danger red.
 */
const PALETTE: Record<Theme, Record<Ink | Bg, string>> = {
  dark: {
    muted: "#a3a3a3",
    faint: "#6b6b6b",
    accent: "#ececec",
    ok: "#7cc895",
    error: "#ff6b61",
    warn: "#e8b85c",
    code: "#d4d4d4",
    onColor: "#0d0d0d",
    ask: "#ececec",
    "auto-edit": "#e8b85c",
    "full-auto": "#ff6b61",
    plan: "#a3a3a3",
    panel: "#2a2a2a",
    panel2: "#303030",
    add: "#1d3527",
    del: "#3f2227",
    sel: "#383838",
  },
  light: {
    muted: "#5d5d5d",
    faint: "#9b9b9b",
    accent: "#0d0d0d",
    ok: "#1a7f37",
    error: "#d0342c",
    warn: "#8f5f00",
    code: "#3a3a3a",
    onColor: "#ffffff",
    ask: "#0d0d0d",
    "auto-edit": "#8f5f00",
    "full-auto": "#d0342c",
    plan: "#5d5d5d",
    panel: "#f4f4f4",
    panel2: "#ececec",
    add: "#d9f5df",
    del: "#fde4e4",
    sel: "#e5e5e5",
  },
};

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The nearest colour in the 256-colour table: the 6×6×6 cube or the grey ramp. */
function to256(hex: string): number {
  const [r, g, b] = rgb(hex);
  const levels = [0, 95, 135, 175, 215, 255];
  const q = (v: number) => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  const [qr, qg, qb] = [q(r), q(g), q(b)];
  const cubeDist = (levels[qr] - r) ** 2 + (levels[qg] - g) ** 2 + (levels[qb] - b) ** 2;
  const grey = Math.min(23, Math.max(0, Math.round(((r + g + b) / 3 - 8) / 10)));
  const gv = 8 + 10 * grey;
  const greyDist = (gv - r) ** 2 + (gv - g) ** 2 + (gv - b) ** 2;
  return greyDist < cubeDist ? 232 + grey : 16 + 36 * qr + 6 * qg + qb;
}

const sgr = (c: Colors, layer: 38 | 48, hex: string) => (c.depth === "truecolor" ? `${layer};2;${rgb(hex).join(";")}` : `${layer};5;${to256(hex)}`);

// ---------- styled lines ----------

/** How a piece of text is drawn (`STYLE_DEF`). */
export type Style =
  | "bold"
  | "dim"
  | "muted"
  | "faint"
  | "accent"
  | "ok"
  | "error"
  | "warn"
  | "code"
  | "heading"
  | "add"
  | "del"
  | "select"
  | "choice"
  | `mode-${Mode}`
  | `badge-${Mode}`;

/** A styled piece of a line, on a background when it is part of a panel. */
export interface Seg {
  text: string;
  style?: Style;
  bg?: Bg;
}
export type Line = Seg[];

/** What each style is: a colour from the palette, bold or dim; `reverse` is how it still shows without colour. */
const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];
const STYLE_DEF: Record<Style, { fg?: Ink; bg?: Ink; bold?: true; dim?: true; reverse?: true }> = {
  bold: { bold: true },
  dim: { dim: true },
  muted: { fg: "muted" },
  faint: { fg: "faint" },
  accent: { fg: "accent" },
  ok: { fg: "ok" },
  error: { fg: "error" },
  warn: { fg: "warn" },
  code: { fg: "code" },
  heading: { fg: "accent", bold: true },
  add: { fg: "ok" },
  del: { fg: "error" },
  select: { fg: "accent", bold: true, reverse: true },
  choice: { fg: "onColor", bg: "warn", bold: true, reverse: true },
  ...(Object.fromEntries(MODES.flatMap((m) => [
    [`mode-${m}`, { fg: m }],
    [`badge-${m}`, { fg: "onColor", bg: m, bold: true, reverse: true }],
  ])) as Record<`mode-${Mode}` | `badge-${Mode}`, { fg?: Ink; bg?: Ink; bold?: true; reverse?: true }>),
};

export const modeLabel = (m: Mode): string => ({ ask: say("labelAsk"), "auto-edit": say("labelAutoEdit"), "full-auto": say("fullAuto"), plan: say("labelPlan") })[m];
export const modeHelp = (m: Mode): string => ({
  ask: say("asksBeforeEditsAndCommands"),
  "auto-edit": say("editsAndRunsCommandsWithout"),
  "full-auto": say("alsoDeletesFilesAndUses"),
  plan: say("readsOnlyThenProposesA"),
})[m];

export const plainText = (l: Line) => l.map((s) => s.text).join("");
const lineWidth = (l: Line) => l.reduce((n, s) => n + textWidth(s.text), 0);

/** A line cut to `width` columns, with … when something was cut. */
export function fitLine(l: Line, width: number, ellipsis = true): Line {
  if (lineWidth(l) <= width) return l;
  const out: Line = [];
  let w = 0;
  const room = Math.max(0, width - (ellipsis ? 1 : 0));
  for (const s of l) {
    let t = "";
    for (const ch of s.text) {
      const cw = charWidth(ch);
      if (w + cw > room) break;
      t += ch;
      w += cw;
    }
    if (t) out.push({ ...s, text: t });
    if (w >= room) break;
  }
  if (ellipsis) out.push({ text: "…", style: l.at(-1)?.style, bg: l.at(-1)?.bg });
  return out;
}

/** A line padded with spaces to `width` columns. */
const padLine = (l: Line, width: number): Line => {
  const w = lineWidth(l);
  return w >= width ? fitLine(l, width) : [...l, { text: " ".repeat(width - w) }];
};

/** A line centred in `width` columns. */
const center = (l: Line, width: number): Line => [{ text: " ".repeat(Math.max(0, Math.floor((width - lineWidth(l)) / 2))) }, ...l];

/** Every piece without a background of its own put on `bg`. */
const onBg = (l: Line, bg: Bg): Line => l.map((s) => (s.bg ? s : { ...s, bg }));

/**
 * Lines on a raised panel `width` wide: each padded to the full width on the background, with a coloured bar on the
 * left when `bar` is given (the mode's colour for the prompt, warn for a question). Content should be at most
 * `width - 4` wide. A line whose pieces carry their own background (a diff's added line) keeps it across the row.
 */
export function panel(lines: Line[], width: number, opts: { bar?: Style; bg?: Bg } = {}): Line[] {
  const bg = opts.bg ?? "panel";
  const inner = Math.max(1, width - 4);
  return lines.map((l) => onBg([{ text: opts.bar ? "┃" : " ", style: opts.bar }, { text: " " }, ...padLine(l, inner), { text: "  " }], l.find((s) => s.bg)?.bg ?? bg));
}

/**
 * Word-wraps styled text to `width` columns. `first` goes before the first line, `rest` before the others (an indent
 * or a bar); they count toward the width.
 */
export function wrapSegs(segs: Line, width: number, first: Line = [], rest: Line = first.map((s) => ({ ...s, text: " ".repeat(textWidth(s.text)) }))): Line[] {
  const chars = segs.flatMap((s) => [...clean(s.text)].map((ch) => ({ ch, style: s.style, bg: s.bg })));
  const out: Line[] = [];
  let i = 0;
  let isFirst = true;
  do {
    const prefix = isFirst ? first : rest;
    const room = Math.max(1, width - lineWidth(prefix));
    let w = 0;
    let end = i;
    let lastSpace = -1;
    while (end < chars.length) {
      const cw = charWidth(chars[end].ch);
      if (w + cw > room) break;
      if (chars[end].ch === " ") lastSpace = end;
      w += cw;
      end++;
    }
    // Break at the last space when the line is full and a word goes on past it.
    let next = end;
    if (end < chars.length && lastSpace > i && chars[end].ch !== " ") {
      end = lastSpace;
      next = lastSpace + 1;
    } else if (end < chars.length && chars[end].ch === " ") next = end + 1;
    const line: Line = [...prefix];
    for (const c of chars.slice(i, end)) {
      const last = line.at(-1);
      if (last && last.style === c.style && last.bg === c.bg && line.length > prefix.length) last.text += c.ch;
      else line.push({ text: c.ch, style: c.style, bg: c.bg });
    }
    out.push(line);
    i = next === i ? i + 1 : next;
    isFirst = false;
  } while (i < chars.length);
  return out;
}

/** Inline Markdown in a line: **bold**, `code`, $math$ as Unicode (textart.ts); the rest as it is. */
export function inline(text: string, base?: Style): Line {
  const out: Line = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push({ text: inlineMath(text.slice(at, m.index)), style: base });
    const t = m[0];
    out.push(t.startsWith("`") ? { text: t.slice(1, -1), style: "code" } : { text: t.slice(2, -2), style: "bold" });
    at = m.index + t.length;
  }
  if (at < text.length) out.push({ text: inlineMath(text.slice(at)), style: base });
  return out.length ? out : [{ text: "", style: base }];
}

/**
 * A reply still being written, made well-formed so it doesn't jump when the rest arrives: a half-typed fence (`` ` ``,
 * ``` `` ```) at the end is held back, and a last line with an open `**` or `` ` `` is closed for now.
 */
export function closeStreaming(text: string): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  if (/^\s*`{1,2}$/.test(lines.at(-1) ?? "")) lines.pop();
  const fences = lines.filter((l) => /^\s*(```|~~~)/.test(l)).length;
  if (fences % 2 === 0 && lines.length) {
    let last = lines[lines.length - 1];
    if ((last.match(/`/g)?.length ?? 0) % 2) last += "`";
    if ((last.replace(/`[^`]*`/g, "").match(/\*\*/g)?.length ?? 0) % 2) last = last.replace(/\*\*\s*$/, "") + (/\*\*\s*$/.test(last) ? "" : "**");
    lines[lines.length - 1] = last;
  }
  return lines.join("\n");
}

/**
 * A reply's Markdown as lines: headings, lists, quotes, code blocks on a panel, rules, tables as they are; Mermaid
 * blocks and math ($$…$$, ```latex) drawn as text (textart.ts). `streaming`: it is still being written.
 */
export function markdown(text: string, width: number, indent = "  ", opts: { streaming?: boolean } = {}): Line[] {
  const out: Line[] = [];
  const pre: Line = [{ text: indent }];
  let code: { lang: string; lines: string[]; open: boolean } | null = null;
  let math: string[] | null = null;
  const block = (rows: Line[]) => {
    const w = Math.max(8, width - indent.length);
    out.push(...panel(rows.length ? rows : [[]], w, { bg: "panel2" }).map((l) => [{ text: indent }, ...l]));
  };
  const flush = () => {
    if (!code) return;
    const w = Math.max(8, width - indent.length);
    const lang = code.lang.toLowerCase();
    // A diagram is drawn once it is whole; while it streams, its source shows.
    const drawn = lang === "mermaid" && !(opts.streaming && code.open) ? mermaidText(code.lines.join("\n")) : null;
    const isMath = lang === "latex" || lang === "math" || lang === "tex" || lang === "katex";
    const body: Line[] = drawn
      ? drawn.flatMap((l) => wrapSegs([{ text: l }], w - 4))
      : isMath
        ? code.lines.filter((l) => l.trim()).flatMap((l) => wrapSegs([{ text: latexText(l) }], w - 4))
        : code.lines.flatMap((l) => wrapSegs([{ text: l, style: "code" }], w - 4));
    block([...(code.lang ? [[{ text: drawn ? "diagram" : isMath ? "math" : code.lang, style: "muted" as const }]] : []), ...body]);
    code = null;
  };
  let table: string[] | null = null;
  // A table: columns lined up when they fit, else each row as "header: value" lines.
  const flushTable = () => {
    if (!table) return;
    const rows = table.map((l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim()));
    table = null;
    const isRule = (r: string[]) => r.every((c) => /^:?-{2,}:?$/.test(c));
    const head = rows[0];
    const body = rows.slice(1).filter((r) => !isRule(r));
    const n = Math.max(...rows.map((r) => r.length));
    const cells = [head, ...body].map((r) => Array.from({ length: n }, (_, i) => inline(r[i] ?? "")));
    const widths = Array.from({ length: n }, (_, i) => Math.max(...cells.map((r) => lineWidth(r[i]))));
    const room = width - indent.length;
    if (widths.reduce((a, w) => a + w, 0) + 3 * (n - 1) <= room) {
      const row = (r: Line[], bold: boolean): Line => [{ text: indent }, ...r.flatMap((c, i): Line => [...c.map((x) => (bold ? { ...x, style: "bold" as const } : x)), ...(i < n - 1 ? [{ text: " ".repeat(widths[i] - lineWidth(c)) }, { text: " │ ", style: "faint" as const }] : [])])];
      out.push(row(cells[0], true), [{ text: indent }, { text: widths.map((w) => "─".repeat(w)).join("─┼─"), style: "faint" }], ...cells.slice(1).map((r) => row(r, false)));
      return;
    }
    for (const r of cells.slice(1)) {
      if (out.length && plainText(out.at(-1)!).trim()) out.push([]);
      r.forEach((c, i) => out.push(...wrapSegs(c, width, [...pre, { text: `${plainText(cells[0][i]) || `${i + 1}`}: `, style: "muted" }], [...pre, { text: "  " }])));
    }
  };
  const flushMath = () => {
    if (!math) return;
    const w = Math.max(8, width - indent.length);
    block(math.filter((l) => l.trim()).flatMap((l) => wrapSegs([{ text: latexText(l) }], w - 4)));
    math = null;
  };
  for (const raw of clean(opts.streaming ? closeStreaming(text.trim()) : text.trim()).split("\n")) {
    if (!code && !math && /^\s*\|.*\|\s*$/.test(raw)) {
      (table ??= []).push(raw);
      continue;
    }
    flushTable();
    const open = /^\s*(```|~~~)\s*([\w+-]*)/.exec(raw);
    if (code) {
      if (open && !open[2]) {
        code.open = false;
        flush();
      } else code.lines.push(raw);
      continue;
    }
    if (open) {
      code = { lang: open[2], lines: [], open: true };
      continue;
    }
    // Display math: $$ … $$ or \[ … \] on lines of their own, or on one line.
    const one = /^\s*(?:\$\$(.+)\$\$|\\\[(.+)\\\])\s*$/.exec(raw);
    if (!math && one) {
      math = [one[1] ?? one[2]];
      flushMath();
      continue;
    }
    if (/^\s*(\$\$|\\\[|\\\])\s*$/.test(raw)) {
      if (math) flushMath();
      else math = [];
      continue;
    }
    if (math) {
      math.push(raw);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (heading) {
      if (out.length && plainText(out.at(-1)!).trim()) out.push([]);
      out.push(...wrapSegs(inline(heading[2].replace(/\*\*/g, ""), "heading"), width, pre));
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) {
      out.push([{ text: indent }, { text: "─".repeat(Math.max(1, Math.min(40, width - indent.length))), style: "faint" }]);
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
    if (bullet) {
      const deep = " ".repeat(Math.min(6, bullet[1].length));
      const task = /^\[( |x)\]\s+(.*)$/i.exec(bullet[2]);
      const mark: Seg = task ? { text: task[1] === " " ? "☐ " : "☑ ", style: task[1] === " " ? "muted" : "ok" } : { text: "• ", style: "accent" };
      out.push(...wrapSegs(inline(task ? task[2] : bullet[2]), width, [...pre, { text: deep }, mark]));
      continue;
    }
    const numbered = /^(\s*)(\d+[.)])\s+(.*)$/.exec(raw);
    if (numbered) {
      out.push(...wrapSegs(inline(numbered[3]), width, [...pre, { text: " ".repeat(Math.min(6, numbered[1].length)) }, { text: `${numbered[2]} `, style: "accent" }]));
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(raw);
    if (quote) {
      out.push(...wrapSegs(inline(quote[1], "muted"), width, [...pre, { text: "│ ", style: "faint" }]));
      continue;
    }
    out.push(...wrapSegs(inline(raw), width, pre));
  }
  flush();
  flushMath();
  flushTable();
  return out;
}

// ---------- diffs ----------

/** One line of a diff: kept, added or removed, with its number in the file (the new file's, or the old one's for a removed line). */
export interface DiffRow {
  kind: " " | "+" | "-";
  text: string;
  n: number;
}

/**
 * The lines that changed between two texts, with `context` kept lines around each change and null between hunks.
 * Common lines at the start and end are skipped first, so a small edit in a big file is cheap; a change too big to
 * line up (over ~250K line pairs) shows as removed then added.
 */
export function diffRows(before: string, after: string, context = 2): (DiffRow | null)[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const mid: DiffRow[] = [];
  if (x.length * y.length > 250_000) {
    x.forEach((t, i) => mid.push({ kind: "-", text: t, n: start + i + 1 }));
    y.forEach((t, i) => mid.push({ kind: "+", text: t, n: start + i + 1 }));
  } else {
    // Longest common subsequence over the changed middle.
    const L = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        mid.push({ kind: " ", text: y[j], n: start + j + 1 });
        i++;
        j++;
      } else if (i < x.length && (j >= y.length || L[i + 1][j] >= L[i][j + 1])) {
        // Removed lines before added ones, as diffs usually show them.
        mid.push({ kind: "-", text: x[i], n: start + i + 1 });
        i++;
      } else {
        mid.push({ kind: "+", text: y[j], n: start + j + 1 });
        j++;
      }
    }
  }
  const all: DiffRow[] = [
    ...b.slice(Math.max(0, start - context), start).map((t, k, s) => ({ kind: " " as const, text: t, n: start - s.length + k + 1 })),
    ...mid,
    ...b.slice(b.length - end, b.length - end + context).map((t, k) => ({ kind: " " as const, text: t, n: b.length - end + k + 1 })),
  ];
  // Keep changed lines and `context` lines around them; a gap between kept runs becomes null.
  const keep = all.map((r, k) => r.kind !== " " || all.slice(Math.max(0, k - context), k + context + 1).some((o) => o.kind !== " "));
  const out: (DiffRow | null)[] = [];
  all.forEach((r, k) => {
    if (keep[k]) out.push(r);
    else if (out.length && out.at(-1) !== null) out.push(null);
  });
  while (out.at(-1) === null) out.pop();
  return out;
}

/** Diff rows as lines on their backgrounds: green for added, red for removed; `returns`: say how each line ends. */
function diffLines(rows: (DiffRow | null)[], width: number, returns: boolean): Line[] {
  const nw = Math.max(2, ...rows.map((r) => String(r?.n ?? "").length));
  return rows.map((r): Line => {
    if (!r) return [{ text: `${" ".repeat(nw)}  ⋯`, style: "faint" }];
    const bg: Bg | undefined = r.kind === "+" ? "add" : r.kind === "-" ? "del" : undefined;
    const style: Style | undefined = r.kind === "+" ? "add" : r.kind === "-" ? "del" : undefined;
    return fitLine([{ text: `${String(r.n).padStart(nw)} `, style: "faint", bg }, { text: `${r.kind} ${visibleLine(r.text, returns)}`, style, bg }], width);
  });
}

// ---------- the transcript ----------

type ToolItem = Extract<AgentItem, { kind: "tool" }>;

export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** How a tool call is named in the transcript: a verb and what it acts on. */
const toolVerbs = (): Record<string, string> => ({
  read_file: say("labelRead"),
  write_file: say("labelWrite"),
  edit_file: say("labelEdit"),
  multi_edit: say("labelEdit"),
  apply_patch: say("labelPatch"),
  move_file: say("labelMove"),
  delete_file: say("labelDelete"),
  list_dir: say("labelList"),
  glob: say("labelFind"),
  grep: say("labelSearch"),
  run_command: say("labelRun"),
  start_background: say("labelStart"),
  read_background: say("outputOf"),
  stop_background: say("labelStop2"),
  read_terminal: say("readTerminal"),
  web_search: say("webSearch"),
  fetch_url: say("labelFetch"),
  task: say("labelAgent"),
  skill: say("labelSkill"),
  git_status: say("gitStatus"),
  git_diff: say("gitDiff"),
  git_log: say("gitLog"),
  git_blame: say("gitBlame"),
  git_commit: say("labelCommit"),
  git_branch: say("labelBranch"),
  update_todos: say("labelTodos2"),
  run_script: say("labelScript"),
  search_sessions: say("searchSessions"),
  read_output: say("readOutput"),
  browser_open: say("labelOpen"),
  ask_user: say("labelQuestion"),
  request_secret: say("labelSecret"),
  propose_plan: say("labelPlan"),
});

/** A small icon per kind of tool, so a run of tool rows reads at a glance. */
function toolIcon(name: string): string {
  if (/^(read_|list_dir)/.test(name)) return "→";
  if (/^(glob|grep|search_)/.test(name)) return "✱";
  if (/^(write_file|edit_file|multi_edit|apply_patch|move_file|delete_file)$/.test(name)) return "✎";
  if (/^(web_search|fetch_url|browser_|user_browser_)/.test(name)) return "◍";
  if (/^(run_command|start_background|stop_background|run_script)$/.test(name)) return "$";
  if (name.startsWith("git_")) return "±";
  if (name === "task") return "◈";
  if (name === "update_todos") return "☰";
  return "•";
}

/** What a call acts on, as it is: names that differ only in their spaces look different in a question. */
export const wholeTarget = (it: Pick<ToolItem, "name" | "args">) => {
  const a = it.args;
  if (it.name === "move_file") return visible(`${String(a.from ?? "")} → ${String(a.to ?? "")}`);
  const v = a.command ?? a.path ?? a.pattern ?? a.url ?? a.query ?? a.description ?? a.name ?? a.from ?? a.ref ?? a.message ?? "";
  return visible(String(v));
};
/** The same on one line, for the transcript. */
export const toolTarget = (it: Pick<ToolItem, "name" | "args">) => wholeTarget(it).replace(/\s+/g, " ").trim();

/** Lines added and removed between two texts (a quick count by lines, for the transcript's +n −m). */
export function lineChanges(before: string, after: string): { add: number; del: number } {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  const ca = count(a);
  let same = 0;
  for (const x of b) {
    const n = ca.get(x) ?? 0;
    if (n > 0) {
      same++;
      ca.set(x, n - 1);
    }
  }
  return { add: b.length - same, del: a.length - same };
}

const MAX_DIFF = 14;

/**
 * One tool call. Most are a quiet row: an icon (a spinner while it runs), the verb and its target, and under it only
 * what matters (an error, a question). A command is a block panel with `$ command` and the end of its output; an edit
 * is its row and then the diff on a panel, with line numbers.
 */
export function toolLines(it: ToolItem, width: number, tick = 0): Line[] {
  const running = it.status === "running";
  const iconStyle: Style = running ? "accent" : it.status === "error" ? "error" : it.status === "waiting" ? "warn" : "muted";
  const icon: Seg = { text: running ? SPINNER[tick % SPINNER.length] : toolIcon(it.name), style: iconStyle };
  const tail: Line = [];
  if (it.sub?.length) tail.push({ text: say("steps", { count: it.sub.filter((s) => s.kind === "tool").length }), style: "muted" });
  if (it.status === "denied") tail.push({ text: say("labelDeclined"), style: "muted" });
  if (it.status === "stopped") tail.push({ text: say("labelStopped"), style: "muted" });
  if (it.status === "waiting") tail.push({ text: say("waitingForYou"), style: "warn" });
  if (it.background?.status === "running") tail.push({ text: say("inTheBackground"), style: "muted" });
  const output = clean(it.output ?? "").trim();
  const block = width - 2;
  const indent = (ls: Line[]) => ls.map((l): Line => [{ text: "  " }, ...l]);

  if (it.name === "run_command" || it.name === "start_background") {
    const rows: Line[] = wrapSegs([{ text: String(it.args.command ?? ""), style: "code" }], block - 4, [{ text: "$ ", style: iconStyle === "muted" ? "faint" : iconStyle }]).slice(0, 4);
    rows[rows.length - 1] = [...rows[rows.length - 1], ...(running ? [{ text: `  ${SPINNER[tick % SPINNER.length]}`, style: "accent" as const }] : []), ...tail];
    if ((it.status === "done" || it.status === "error") && output) {
      // The end of a command's output: where its result usually is.
      const lines = output.split("\n").filter((l) => l.trim() && !/^\[exit code 0\]$/.test(l.trim()));
      const shown = lines.slice(-4);
      if (lines.length > shown.length) rows.push([{ text: say("linesBefore", { count: lines.length - shown.length }), style: "faint" }]);
      for (const l of shown) rows.push([{ text: l, style: /^\[exit code [1-9]/.test(l) || it.status === "error" ? "error" : "muted" }]);
    }
    return indent(panel(rows, block, { bar: it.status === "error" ? "error" : running ? "accent" : "faint" }));
  }

  const verb = toolVerbs()[it.name] ?? it.name;
  const target = toolTarget(it);
  const head: Line = [{ text: "  " }, icon, { text: " " }, { text: verb, style: running ? "bold" : undefined }];
  if (target) head.push({ text: ` ${target}`, style: "muted" });
  const edits = it.edits ?? (it.edit ? [it.edit] : []);
  if (edits.length) {
    const n = edits.reduce((s, e) => {
      const c = lineChanges(e.before, e.after);
      return { add: s.add + c.add, del: s.del + c.del };
    }, { add: 0, del: 0 });
    head.push({ text: "  " }, { text: `+${n.add}`, style: "add" }, { text: " " }, { text: `−${n.del}`, style: "del" });
  }
  const out: Line[] = [fitLine([...head, ...tail], width)];
  if (it.status === "done" && edits.length) {
    const rows: Line[] = [];
    for (const e of edits) {
      if (edits.length > 1) rows.push([{ text: e.path, style: "muted" }]);
      rows.push(...diffLines(diffRows(e.before, e.after), block - 4, mixedReturns(e.before, e.after)));
    }
    const shown = rows.length > MAX_DIFF ? [...rows.slice(0, MAX_DIFF), [{ text: say("moreLines", { count: rows.length - MAX_DIFF }), style: "faint" as const }]] : rows;
    if (shown.length) out.push(...indent(panel(shown, block)));
  }
  const under = (text: string, style: Style) => wrapSegs([{ text, style }], width, [{ text: "    └ ", style: "faint" }], [{ text: "      " }]).slice(0, 3);
  if (it.status === "error" && output) out.push(...under(output.split("\n")[0], "error"));
  else if (it.status === "done" && it.name === "ask_user") out.push(...under(String(it.args.question ?? ""), "warn"));
  return out;
}

/** The transcript as lines `width` wide: your messages, the replies, the tool calls, plans, notes and errors. */
export function transcript(items: readonly AgentItem[], width: number, tick = 0): Line[] {
  const out: Line[] = [];
  const gap = () => out.length && plainText(out.at(-1)!) !== "" && out.push([]);
  let lastTool = false;
  for (const it of items) {
    const afterTool = lastTool;
    if (it.kind !== "checkpoint") lastTool = false;
    if (it.kind !== "tool" && it.kind !== "checkpoint" && afterTool) gap();
    switch (it.kind) {
      case "user": {
        gap();
        if (it.auto) {
          const t = it.text.replace(/^\(Sent by NeuralGTR Code, not the user\.\)\s*/, "").split("\n")[0];
          out.push(...wrapSegs([{ text: t, style: "muted" }], width, [{ text: "  · ", style: "faint" }]));
        } else {
          const text = it.command ?? it.text;
          const rows = text.split("\n").flatMap((l) => wrapSegs([{ text: l }], width - 4));
          if (it.attachments?.length) rows.push([{ text: `📎 ${it.attachments.map((a) => a.name).join(", ")}`, style: "muted" }]);
          if (it.queued) rows.push([{ text: say("sentWhenThisTurnEnds"), style: "muted" }]);
          out.push(...panel([[], ...rows, []], width, { bar: it.steer || it.queued ? "warn" : "accent" }));
        }
        out.push([]);
        break;
      }
      case "assistant":
        if (it.text.trim()) {
          gap();
          out.push(...markdown(it.text, width, "  ", { streaming: it.streaming }));
        } else if (it.streaming && it.drafting) out.push([{ text: "  " }, { text: SPINNER[tick % SPINNER.length], style: "accent" }, { text: say("writingK", { value: it.drafting.path ?? it.drafting.name, value2: Math.round(it.drafting.chars / 1000) }), style: "muted" }]);
        else if (it.streaming && it.reasoning) out.push([{ text: "  " }, { text: SPINNER[tick % SPINNER.length], style: "accent" }, { text: say("labelThinking"), style: "muted" }]);
        if (it.retry) out.push([{ text: "  ↻ ", style: "warn" }, { text: it.retry, style: "warn" }]);
        else if (!it.streaming && it.retries?.length) out.push(...wrapSegs([{ text: it.retries.join(" "), style: "faint" }], width, [{ text: "  ↻ ", style: "faint" }]));
        break;
      case "tool":
        if (!afterTool) gap();
        out.push(...toolLines(it, width, tick));
        lastTool = true;
        break;
      case "plan": {
        gap();
        const status = it.status === "proposed" ? say("approveToCarryItOut") : it.status === "approved" ? "  approved" : "  changed";
        out.push(...panel([[], [{ text: say("labelPlan"), style: "mode-plan" }, { text: status, style: "muted" }], [], ...markdown(it.plan, width - 4, ""), []], width, { bar: "mode-plan" }));
        break;
      }
      case "compaction":
        gap();
        out.push([{ text: "  ✻ ", style: "faint" }, { text: it.status === "running" ? say("summingUpTheSessionSo") : it.status === "done" ? say("earlierWorkSummedUpSteps", { steps: it.steps }) : say("couldnTSumUpThe"), style: "muted" }]);
        break;
      case "error":
        gap();
        out.push(...wrapSegs([{ text: it.text, style: "error" }], width, [{ text: "  ✗ ", style: "error" }]));
        break;
      case "checkpoint":
        break;
    }
  }
  while (out.length && plainText(out.at(-1)!) === "") out.pop();
  return out;
}

// ---------- the screen ----------

/** What the frame asks you about over the input box. */
export type Question =
  /**
   * A tool call that needs your answer; `choices` are labels, `selected` the one Enter picks (`chosen`: by you). What
   * doesn't fit is cut in the middle until you page through it, from line `at`.
   */
  | { kind: "tool"; tool: ToolItem | undefined; choices: string[]; selected: number; chosen?: boolean; at?: number }
  /** A secret for the agent's commands (docs/product/code.md#secrets): typed here, drawn as dots, kept out of the session. */
  | { kind: "secret"; name: string; reason: string; value: string; error?: string }
  /** Turning a plugin on (docs/product/code.md#plugins). */
  | { kind: "plugin"; name: string; scope: "user" | "project"; summary: string; dir: string; selected: number }
  /** A yes or no about something else ngtr would start: a project's MCP servers. */
  | { kind: "confirm"; title: string; text: string; selected: number }
  /** One of several answers (a browser asking to pair through the account); the last is the "no". */
  | { kind: "pick"; title: string; text: string; choices: string[]; selected: number };

/** A list over the input box: the / menu, or a pick (a model). */
export interface Menu {
  title?: string;
  items: { label: string; detail?: string; hint?: string }[];
  selected: number;
}

/**
 * The reply the model hasn't started yet, if that's where the turn is: the newest item is a streaming reply with no
 * text, reasoning or tool call being written (as the Code page's wait line, components/code/code-workspace.tsx).
 * Its `retry` note, when the stream client is waiting to try again, is said as it is.
 */
export function replyNotStarted(items: readonly AgentItem[]): Pick<Extract<AgentItem, { kind: "assistant" }>, "id" | "retry" | "reading"> | null {
  const last = items.at(-1);
  if (last?.kind !== "assistant" || !last.streaming || last.text || last.reasoning || last.drafting) return null;
  return { id: last.id, ...(last.retry ? { retry: last.retry } : {}), ...(last.reading ? { reading: last.reading } : {}) };
}

export interface Screen {
  project: string;
  root: string;
  /** The project's git branch, when it is a repository. */
  branch?: string;
  model: string;
  mode: Mode;
  sandbox: boolean;
  /** How many plugins are on. */
  plugins: number;
  version: string;
  items: readonly AgentItem[];
  todos: readonly Todo[];
  editor: Editor;
  status: "idle" | "working";
  /** How long the turn has been working, in seconds. */
  elapsed: number;
  /**
   * While the model hasn't started its reply: what it's waiting for, in the main app's words ("Starting the GPU…",
   * lib/chat/wait-status.ts), said instead of "Working". Null once it writes, and for the first quiet seconds.
   */
  wait?: WaitStage | null;
  /** The spinner's frame. */
  tick: number;
  /** Lines scrolled up from the bottom of the transcript. */
  scroll: number;
  /** A short note over the box (an error, a hint), or null. */
  note: string | null;
  question: Question | null;
  menu: Menu | null;
  /** Help, plugins, ...: shown over the transcript until Esc. */
  panel: { title: string; lines: Line[] } | null;
  /** Files and command output waiting to go with the next message. */
  attached?: string[];
  /** The open sessions as tabs; the bar shows when there are two or more. */
  tabs?: TabInfo[];
  /** The /diff viewer, over the transcript. */
  viewer?: DiffView | null;
}

export interface TabInfo {
  title: string;
  current: boolean;
  running: boolean;
  /** Waiting for an answer (an approval) while another tab is in front. */
  waiting: boolean;
}

/** The tab bar: each open session's number and title, the current one highlighted, ● working, △ waiting for you. */
export function tabBar(tabs: readonly TabInfo[], width: number): Line {
  // Each tab takes its title and three spaces around it.
  const each = Math.max(8, Math.min(28, Math.floor((width - 1) / Math.max(1, tabs.length)) - 3));
  const line: Line = [{ text: " " }];
  tabs.forEach((t, i) => {
    const mark = t.waiting ? "△ " : t.running ? "● " : "";
    const title = `${i + 1} ${mark}${t.title.replace(/\s+/g, " ")}`;
    const cut = textWidth(title) > each ? `${[...title].slice(0, each - 1).join("")}…` : title.padEnd(each);
    line.push({ text: ` ${cut} `, style: t.current ? "select" : t.waiting ? "warn" : "muted" }, { text: " " });
  });
  return line;
}

/** A line cut or padded to exactly `w` columns. */
const padTo = (l: Line, w: number): Line => {
  const cut = fitLine(l, w);
  const n = w - lineWidth(cut);
  return n > 0 ? [...cut, { text: " ".repeat(n), bg: cut.at(-1)?.bg }] : cut;
};

const STATUS_STYLE: Record<string, Style> = { M: "warn", A: "ok", "?": "ok", D: "error", R: "accent" };

/**
 * The /diff viewer: the changed files as a tree on the left and the selected file's diff on the right; under 80
 * columns one at a time (Enter opens a file, Esc goes back). `height` rows in all.
 */
export function diffViewLines(v: DiffView, width: number, height: number): Line[] {
  const total = v.files.reduce((a, f) => ({ add: a.add + f.added, del: a.del + f.removed }), { add: 0, del: 0 });
  const head: Line = [{ text: say("labelChanges"), style: "bold" }, { text: say("fileCount", { count: v.files.length }), style: "muted" }, { text: `+${total.add} `, style: "add" }, { text: `−${total.del}`, style: "del" }];
  const hint: Line = [{ text: say("filePgupPgdnScrollR"), style: "faint" }];
  const room = Math.max(1, height - 2);
  if (!v.files.length) return [head, [], [{ text: say("noChangesAgainstTheLast"), style: "muted" }], hint];
  const wide = width >= 80;
  const tree = fileTree(v.files.map((f) => f.path));
  const treeLines = (w: number): Line[] =>
    tree.map((r) => {
      if (r.file === null) return padTo([{ text: `  ${"  ".repeat(r.depth)}${r.label}`, style: "faint" }], w);
      const f = v.files[r.file];
      const sel = r.file === v.selected;
      return padTo(
        [
          { text: `  ${"  ".repeat(r.depth)}`, bg: sel ? "sel" : undefined },
          { text: `${f.status} `, style: STATUS_STYLE[f.status], bg: sel ? "sel" : undefined },
          { text: r.label, style: sel ? "bold" : undefined, bg: sel ? "sel" : undefined },
          { text: f.binary ? " bin" : ` +${f.added} −${f.removed}`, style: "faint", bg: sel ? "sel" : undefined },
        ],
        w,
      );
    });
  const f = v.files[Math.min(v.selected, v.files.length - 1)];
  const diffLines = (w: number): Line[] => {
    const returns = mixedReturns(f.rows.map((r) => (r ? `${r.text}\n` : "")).join(""));
    const numW = String(Math.max(1, ...f.rows.map((r) => r?.n ?? 0))).length;
    const rows: Line[] = f.binary
      ? [[{ text: say("aBinaryFileNotShown"), style: "muted" }]]
      : f.rows.map((r) =>
          r === null
            ? [{ text: `${" ".repeat(numW + 2)}⋯`, style: "faint" }]
            : padTo([{ text: ` ${String(r.n).padStart(numW)} `, style: "faint", bg: r.kind === "+" ? "add" : r.kind === "-" ? "del" : undefined }, { text: `${r.kind} ${visibleLine(r.text, returns).replace(/\t/g, "  ")}`, style: r.kind === "+" ? "add" : r.kind === "-" ? "del" : "code", bg: r.kind === "+" ? "add" : r.kind === "-" ? "del" : undefined }], w),
        );
    return [[{ text: ` ${f.path}`, style: "bold" }, { text: `  +${f.added} −${f.removed}`, style: "muted" }], ...rows.slice(v.scroll)];
  };
  // The tree scrolls to keep the selected file in view.
  const keep = (lines: Line[], at: number) => lines.slice(Math.max(0, Math.min(at - Math.floor(room / 2), lines.length - room)), Math.max(0, Math.min(at - Math.floor(room / 2), lines.length - room)) + room);
  const selRow = tree.findIndex((r) => r.file === v.selected);
  if (!wide) {
    const body = v.focus === "diff" ? diffLines(width).slice(0, room) : keep(treeLines(width), selRow);
    return [head, ...body, ...Array.from({ length: room - body.length }, (): Line => []), [{ text: v.focus === "diff" ? say("pgupPgdnScrollEscBack") : say("fileEnterOpensItR"), style: "faint" }]];
  }
  const lw = Math.min(40, Math.max(24, Math.floor(width * 0.3)));
  const left = keep(treeLines(lw), selRow);
  const right = diffLines(width - lw - 1).slice(0, room);
  const out: Line[] = [head];
  for (let i = 0; i < room; i++) out.push([...padTo(left[i] ?? [], lw), { text: "│", style: "faint" }, ...(right[i] ?? [])]);
  return [...out, hint];
}

/** Turns a line into terminal text in the given colours; without colour only bold, dim and reverse are kept. */
export function paint(l: Line, c: Colors = { depth: "256", theme: "dark" }): string {
  const pal = c.palette ? { ...PALETTE[c.theme], ...c.palette } : PALETTE[c.theme];
  return l
    .map((s) => {
      // Whatever a text holds, only the colours below reach the terminal as codes.
      const text = s.text.replace(CONTROLS, "");
      const def = s.style ? STYLE_DEF[s.style] : {};
      const codes: string[] = [];
      if (def.bold) codes.push("1");
      if (def.dim) codes.push("2");
      if (c.depth === "none") {
        if (def.reverse) codes.push("7");
      } else {
        if (def.fg) codes.push(sgr(c, 38, pal[def.fg]));
        const bg = def.bg ?? s.bg;
        if (bg) codes.push(sgr(c, 48, pal[bg]));
      }
      return codes.length ? `\x1b[${codes.join(";")}m${text}\x1b[0m` : text;
    })
    .join("");
}

const home = (p: string) => {
  const h = process.env.HOME;
  return h && p.startsWith(h) ? `~${p.slice(h.length)}` : p;
};

/** NeuralGTR's block-letter mark for the start screen: three rows of half blocks per letter. */
const GLYPHS: Record<string, string[]> = {
  N: ["█▄ █", "█ ▀█", "▀  ▀"],
  E: ["█▀▀▀", "█▀▀ ", "▀▀▀▀"],
  U: ["█  █", "█  █", "▀▀▀▀"],
  R: ["█▀▀▄", "█▀▀▄", "▀  ▀"],
  A: ["▄▀▀▄", "█▀▀█", "▀  ▀"],
  L: ["█   ", "█   ", "▀▀▀▀"],
  G: ["█▀▀▀", "█ ▀█", "▀▀▀▀"],
  T: ["▀▀█▀▀", "  █  ", "  ▀  "],
};
const word = (w: string, row: number) => [...w].map((ch) => GLYPHS[ch][row]).join(" ");
export const LOGO: Line[] = [0, 1, 2].map((r) => [{ text: word("NEURAL", r), style: "muted" }, { text: "  " }, { text: word("GTR", r), style: "accent" }]);

/** The start screen, while the session has nothing in it: the mark, where you are, and the keys to start with. */
export function welcome(s: Screen, width: number): Line[] {
  const logo: Line[] = lineWidth(LOGO[0]) + 4 <= width ? LOGO : [[{ text: "NeuralGTR", style: "bold" }]];
  const facts: Line[] = [
    [{ text: "Code", style: "bold" }, { text: `  ${s.version}`, style: "faint" }],
    [],
    [{ text: s.project, style: "bold" }, { text: `  ${home(s.root)}`, style: "muted" }],
    [{ text: modeLabel(s.mode), style: `mode-${s.mode}` }, { text: ` · ${modeHelp(s.mode)}`, style: "muted" }],
    s.sandbox ? [{ text: say("sandboxOn"), style: "ok" }, { text: say("commandsCanTWriteOutside"), style: "muted" }] : [{ text: say("sandboxOff"), style: "warn" }, { text: say("commandsRunAsYouSandbox"), style: "muted" }],
    ...(s.plugins ? [[{ text: say("pluginsOn", { count: s.plugins }), style: "muted" as const }]] : []),
    [],
    [{ text: "/", style: "accent" }, { text: say("labelCommands"), style: "muted" }, { text: "Shift+Tab", style: "accent" }, { text: say("labelMode"), style: "muted" }, { text: "Esc", style: "accent" }, { text: say("labelStop"), style: "muted" }, { text: "/help", style: "accent" }, { text: say("labelKeys"), style: "muted" }],
  ];
  return [...logo, [], ...facts].map((l) => fitLine(center(l, width), width));
}

/** The keys and commands, for /help. */
export const helpLines = (): Line[] => [
  [{ text: say("labelKeys2"), style: "bold" }],
  ...(
    [
      ["Enter", say("sendWhileItWorksAdd")],
      ["Alt+Enter", say("whileItWorksSendWhen")],
      ["Esc", say("stopTheAgentCloseA")],
      ["Shift+Tab", say("nextModeAskAutoEdit")],
      ["↑ ↓", say("earlierMessagesMoveInA")],
      ["Tab", say("completeACommandOrAn")],
      ["@path", say("attachAFileSrcA")],
      ["!command", say("runItInTheProject")],
      ["Ctrl+G", say("writeTheMessageInVisual")],
      ["Ctrl+P", say("theCommandPaletteTypeTo")],
      ["Ctrl+X <key>", say("theLeaderNNewTab")],
      ["Ctrl+V", say("attachTheImageOnThe")],
      ["PgUp PgDn, wheel", say("scrollTheTranscriptSelectText")],
      ["Ctrl+A / E", say("startEndOfTheLine")],
      ["Ctrl+W / U / K", say("deleteAWordToThe")],
      ["Ctrl+L", say("redrawTheScreen")],
      ["Ctrl+C", say("stopOnAnEmptyLine")],
      ["Ctrl+D", say("quitOnAnEmptyLine")],
    ] as const
  ).map(([k, v]): Line => [{ text: `  ${k.padEnd(16)} `, style: "accent" }, { text: v, style: "muted" }]),
  [],
  [{ text: say("labelCommands2"), style: "bold" }],
  ...(
    [
      ["/model", say("pickTheModel")],
      ["/mode", say("thePermissionModeAlsoAsk")],
      ["/plan <task>", say("readOnlyThenProposeA")],
      ["/goal <goal>", say("keepWorkingAcrossTurnsUntil")],
      ["/approve", say("carryOutThePlanIt")],
      ["/new", say("startANewSession")],
      ["/sessions", say("pickAnotherSessionInThis")],
      ["/diff", say("theChangesInThisFolder")],
      ["/theme, /keys", say("pickTheColoursYourKeys")],
      ["/language", say("pickTheLanguage")],
      ["/undo, /redo", say("takeBackTheLastMessage")],
      ["/btw <question>", say("aSideQuestionEvenWhile")],
      ["/plugins", say("thePluginsAndTheirHooks")],
      ["/browser", say("connectYourOwnBrowserBrowser")],
      ["/phone", say("pairAPhoneOrBrowser")],
      ["/share", say("shareThisSessionAs")],
      ["/review, /test …", say("skillsTheBuiltInsAnd")],
      ["/exit", say("labelQuit")],
    ] as const
  ).map(([k, v]): Line => [{ text: `  ${k.padEnd(16)} `, style: "accent" }, { text: v, style: "muted" }]),
  [],
  [{ text: say("coloursFollowTheTerminalS"), style: "faint" }],
];

/**
 * The prompt: a raised panel with a bar in the mode's colour, the text (wrapped, the last 6 lines shown) and under it
 * the mode and model. The cursor goes where the editor's is.
 */
function inputBox(s: Screen, width: number): { lines: Line[]; cursor: { row: number; col: number } } {
  const inner = width - 4;
  const prompt = "› ";
  const placeholder = s.status === "working" ? say("addToTheTaskOr") : say("askAnythingForCommandsFor");
  const all = hardWrap(prompt + s.editor.text, inner);
  const shownFrom = Math.max(0, all.length - 6);
  const shown = all.slice(shownFrom);
  const before = hardWrap(prompt + s.editor.text.slice(0, s.editor.cursor), inner);
  const row = Math.max(0, Math.min(shown.length - 1, before.length - 1 - shownFrom));
  const style: Style = `mode-${s.mode}`;
  const content: Line[] = shown.map((t, k) =>
    k === 0 && shownFrom === 0
      ? [{ text: prompt, style }, ...(s.editor.text ? [{ text: t.slice(prompt.length) }] : [{ text: placeholder, style: "faint" as const }])]
      : [{ text: t }],
  );
  const shell = s.editor.text.startsWith("!");
  const info: Line = shell
    ? [{ text: say("labelShell"), style: "warn" }, { text: " · ", style: "faint" }, { text: say("runsInTheProjectThe"), style: "muted" }]
    : [{ text: modeLabel(s.mode), style }, { text: " · ", style: "faint" }, { text: s.model }];
  if (s.attached?.length) info.push({ text: " · ", style: "faint" }, { text: `+ ${s.attached.join(", ")}`, style: "accent" });
  return { lines: panel([[], ...content, [], info, []], width, { bar: style }), cursor: { row: 1 + row, col: 2 + textWidth(before.at(-1) ?? "") } };
}

/** Where a question that doesn't fit is cut: the first line left out, how many are shown at once, and the last place to start from. */
export interface Hidden {
  first: number;
  page: number;
  last: number;
}

/** A question's lines in `max` of them: all, or the first and last with what is left out counted, or from line `at`. */
function fitQuestion(lines: Line[], max: number, at: number | undefined): { lines: Line[]; hidden: Hidden | null } {
  if (lines.length <= max) return { lines, hidden: null };
  const page = max - 1;
  const last = lines.length - page;
  const first = Math.ceil(page / 2);
  const hidden = { first, page, last };
  if (at === undefined) return { lines: [...lines.slice(0, first), [{ text: say("linesHidden", { count: last }), style: "warn" }], ...lines.slice(first + last)], hidden };
  const from = Math.max(0, Math.min(at, last));
  return { lines: [...lines.slice(from, from + page), [{ text: say("linesShown", { from: from + 1, to: from + page, count: lines.length }), style: "warn" }]], hidden };
}

/** The whole of a text, line by line, wrapped. */
const wholeText = (text: string, width: number, style: Style, first: Line = []): Line[] =>
  visible(text).split("\n").flatMap((l, i) => wrapSegs([{ text: l, style }], width, i ? first.map((s) => ({ ...s, text: " ".repeat(textWidth(s.text)) })) : first));

/** A question over the box, on a warning panel of at most `max` lines: what it is about, then its choices. */
function questionBox(q: Question, width: number, max: number): { lines: Line[]; hidden: Hidden | null } {
  const inner = width - 4;
  const choices = (labels: string[], selected: number): Line =>
    labels.flatMap((l, k): Seg[] => [k === selected ? { text: ` ❯ ${l} `, style: "choice" } : { text: `   ${l} `, style: "muted" }, { text: "  " }]);
  const title = (t: string): Line => [{ text: "△ ", style: "warn" }, { text: t, style: "warn" }];
  if (q.kind === "confirm" || q.kind === "pick") {
    const [first, ...rest] = q.text.split("\n");
    const labels = q.kind === "pick" ? q.choices : [say("labelYes"), say("labelNo")];
    const body = [[], title(q.title), ...wrapSegs([{ text: first, style: "bold" }], inner), ...rest.flatMap((l) => wrapSegs([{ text: l, style: "muted" }], inner)), [], choices(labels, q.selected), []];
    return { lines: panel(body, width, { bar: "warn" }), hidden: null };
  }
  if (q.kind === "secret") {
    const body = [
      [],
      title(say("secretAsk", { name: q.name })),
      ...wrapSegs([{ text: q.reason, style: "bold" }], inner),
      ...wrapSegs([{ text: say("secretHint"), style: "muted" }], inner),
      [],
      [{ text: "❯ ", style: "muted" as const }, { text: "•".repeat(Math.min(q.value.length, inner - 4)) }] as Line,
      ...(q.error ? wrapSegs([{ text: q.error, style: "error" }], inner) : []),
      [],
    ];
    return { lines: panel(body, width, { bar: "warn" }), hidden: null };
  }
  if (q.kind === "plugin") {
    const body = [
      [],
      title("Plugin"),
      ...wrapSegs([{ text: say("turnOnThePlugin", { name: q.name, scope: q.scope }), style: "bold" }], inner),
      ...q.summary.split("\n").flatMap((l) => wrapSegs([{ text: l, style: "muted" }], inner)),
      ...wrapSegs([{ text: say("fromOnlyTurnOnPlugins", { value: home(q.dir) }), style: "faint" }], inner),
      [],
      choices([say("labelTurnOn"), say("donTRun")], q.selected),
      [],
    ];
    return { lines: panel(body, width, { bar: "warn" }), hidden: null };
  }
  const t = q.tool;
  const what: Line[] = [];
  if (!t) what.push([{ text: say("aToolCallNeedsYour"), style: "bold" }]);
  else if (t.name === "run_command" || t.name === "start_background") {
    what.push([{ text: t.name === "run_command" ? say("runThisCommand") : say("startThisInTheBackground"), style: "bold" }]);
    what.push(...panel(wholeText(wouldRun(t) ?? "", inner - 4, "code", [{ text: "$ ", style: "muted" }]), inner, { bg: "panel2" }));
    if (t.args.cwd) what.push(...wholeText(`in ${String(t.args.cwd)}`, inner, "muted"));
  } else {
    const edits = t.name === "edit_file" || t.name === "write_file" || t.name === "multi_edit" || t.name === "apply_patch";
    const [about, ...more] = (wholeTarget(t) || (edits ? "files" : "")).split("\n");
    what.push(...wrapSegs([{ text: toolVerbs()[t.name] ?? t.name, style: "bold" }, { text: about ? ` ${about}` : "" }, { text: "?", style: "bold" }], inner));
    if (more.length) what.push(...wholeText(more.join("\n"), inner, "muted"));
    what.push(...diffPreview(t, inner));
    const whole = wouldRun(t);
    if (whole) what.push(...panel(wholeText(whole, inner - 4, "code"), inner, { bg: "panel2" }));
    if (t.name === "task") what.push(...wholeText(String(t.args.prompt ?? ""), inner, "muted"));
  }
  if (t?.notice) what.push(...wholeText(t.notice, inner, "warn", [{ text: "▸ ", style: "warn" }]));
  const fit = fitQuestion(what, Math.max(3, max - 5), q.at);
  return { lines: panel([[], title(say("permissionNeeded")), ...fit.lines, [], choices(q.choices, q.selected), []], width, { bar: "warn" }), hidden: fit.hidden };
}

/** What a call that waits would change, line by line: added, removed, or a name of a file in a patch or a note on it. */
export function wouldChange(t: Pick<ToolItem, "name" | "args">): { kind: "+" | "-" | ""; text: string }[] {
  if (t.name === "apply_patch") {
    const patch = String(t.args.patch ?? "");
    const lines = patch.split("\n");
    const returns = mixedReturns(patch);
    return lines.flatMap((l): { kind: "+" | "-" | ""; text: string }[] =>
      /^[+-]/.test(l) ? [{ kind: l[0] as "+" | "-", text: visibleLine(l.slice(1), returns) }] : /^\*\*\* (?!Begin|End)/.test(l) ? [{ kind: "" as const, text: visibleLine(l.replace(/^\*\*\* /, "")) }] : [],
    );
  }
  const also = alsoDoes(t);
  const note = also ? [{ kind: "" as const, text: {
    emptyFile: () => say("also.emptyFile"),
    wholeFile: () => say("also.wholeFile"),
    commitAll: () => say("also.commitAll"),
    commitPaths: () => say("also.commitPaths", { paths: also.paths }),
    newBranch: () => say("also.newBranch"),
  }[also.say]() }] : [];
  const changes = (proposedChanges(t) ?? []).flatMap(({ before, after, everywhere }) => {
    const returns = mixedReturns(before, after);
    const lines = diffRows(before, after, 0).flatMap((r) => (r && r.kind !== " " ? [{ kind: r.kind, text: visibleLine(r.text, returns) }] : []));
    return [...(everywhere ? [{ kind: "" as const, text: say("everywhere") }] : []), ...lines];
  });
  return [...note, ...changes];
}

/** The same on red and green, every line whole: a long one goes on below. */
const diffPreview = (t: Pick<ToolItem, "name" | "args">, width: number): Line[] =>
  wouldChange(t).flatMap(({ kind, text }) => {
    if (!kind) return wrapSegs([{ text, style: "muted" }], width);
    const bg = kind === "+" ? "add" : "del";
    return wrapSegs([{ text: text.replace(/\t/g, "  "), style: bg, bg }], width, [{ text: `${kind} `, style: bg, bg }]).map((l) => padTo(l, width));
  });

/** The menu as a floating panel, the selected row highlighted; at most `max` rows shown around the selection. */
function menuLines(m: Menu, width: number, max: number): Line[] {
  const from = Math.max(0, Math.min(m.selected - Math.floor(max / 2), m.items.length - max));
  const shown = m.items.slice(from, from + max);
  const labelW = Math.min(36, Math.max(...shown.map((i) => textWidth(i.label))) + 2);
  const hintW = Math.max(0, ...shown.map((i) => (i.hint ? textWidth(i.hint) + 2 : 0)));
  const inner = width - 4;
  const rows: Line[] = [];
  if (m.title) rows.push([{ text: m.title, style: "bold" }]);
  shown.forEach((it, k) => {
    const sel = from + k === m.selected;
    const row: Line = [
      { text: sel ? "❯ " : "  ", style: "accent" },
      ...padLine(fitLine([{ text: it.label, style: sel ? "heading" : undefined }], labelW - 2), labelW),
      { text: (it.hint ?? "").padEnd(hintW), style: "faint" as const },
      { text: it.detail ?? "", style: "muted" },
    ];
    rows.push(sel ? onBg(padLine(fitLine(row, inner), inner), "sel") : fitLine(row, inner));
  });
  if (m.items.length > max) rows.push([{ text: `${m.selected + 1} of ${m.items.length}`, style: "faint" }]);
  return panel(rows, width, { bg: "panel2" });
}

/** The todo list while the agent works through one. */
function todoLines(todos: readonly Todo[], width: number): Line[] {
  if (!todos.length || todos.every((t) => t.status === "completed")) return [];
  const mark = { completed: { text: "✓ ", style: "ok" }, in_progress: { text: "◐ ", style: "accent" }, pending: { text: "○ ", style: "faint" } } as const;
  const at = Math.max(0, todos.findIndex((t) => t.status !== "completed"));
  const from = Math.max(0, Math.min(at - 1, todos.length - 5));
  const done = todos.filter((t) => t.status === "completed").length;
  return [
    [{ text: say("labelTodos"), style: "bold" }, { text: `${done}/${todos.length}`, style: "muted" }],
    ...todos.slice(from, from + 5).map((t) => fitLine([{ text: "  " }, mark[t.status], { text: t.content, style: t.status === "completed" ? "faint" : t.status === "in_progress" ? "bold" : "muted" }], width)),
  ];
}

const clock = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

/** The footer: folder:branch, the sandbox and plugins on the left; key hints on the right as they fit. */
function footer(s: Screen, width: number): Line {
  const left: Line = [{ text: " " }, { text: s.project, style: "muted" }, ...(s.branch ? [{ text: `:${s.branch}`, style: "faint" as const }] : []), { text: "  " }];
  left.push(s.sandbox ? { text: say("labelSandbox"), style: "ok" } : { text: say("noSandbox"), style: "faint" });
  if (s.plugins) left.push({ text: say("pluginCount", { count: s.plugins }), style: "muted" });
  const hints: [string, string][] = s.question ? [["←→", say("labelChoose")], ["enter", say("labelAnswer")], ["esc", say("labelDecline")]] : s.status === "working" ? [["esc", say("labelStop3")], ["enter", say("addToTask")]] : [["shift+tab", say("labelMode2")], ["/", say("labelCommands3")], ["/help", say("labelKeys3")]];
  let right: Line = [];
  for (const [k, v] of hints) {
    const next: Line = [...right, ...(right.length ? [{ text: "  " }] : []), { text: k, style: "muted" }, { text: ` ${v}`, style: "faint" }];
    if (lineWidth(left) + lineWidth(next) + 3 > width) break;
    right = next;
  }
  const gapW = width - lineWidth(left) - lineWidth(right) - 1;
  return gapW >= 1 ? [...left, { text: " ".repeat(gapW) }, ...right] : fitLine(left, width);
}

/**
 * One whole screen, `rows` lines of at most `cols` columns: the transcript (its bottom, or scrolled; the start screen
 * when it's empty), the todo list and working line, what is open (a panel, the menu or a question), the prompt panel,
 * and the footer. Returns the lines as styled segments, where the cursor goes (0-based, or null to hide it), and
 * `maxScroll`, how far up the transcript can go, and `hidden`, what of a question doesn't fit.
 */
export function frame(s: Screen, cols: number, rows: number): { lines: Line[]; cursor: { row: number; col: number } | null; maxScroll: number; hidden: Hidden | null } {
  const width = Math.max(20, cols);
  let cursor: { row: number; col: number } | null = null;
  const input = s.question ? null : inputBox(s, width);
  if (input) cursor = input.cursor;
  const over: Line[] = [];
  if (s.menu && input) over.push(...menuLines(s.menu, width, Math.max(3, Math.min(8, rows - input.lines.length - 8))));
  if (s.note) over.push(...wrapSegs([{ text: s.note, style: "muted" }], width, [{ text: "  › ", style: "accent" }]));

  const status: Line[] = [...todoLines(s.todos, width)];
  if (s.status === "working" && !s.question)
    status.push(
      [{ text: "  " }, { text: SPINNER[s.tick % SPINNER.length], style: `mode-${s.mode}` }, { text: ` ${s.wait?.title ?? "Working"}`, style: `mode-${s.mode}` }, { text: say("escToStop", { value: clock(s.elapsed) }), style: "muted" }],
      ...(s.wait?.detail ? wrapSegs([{ text: s.wait.detail, style: "muted" }], width, [{ text: "    " }]) : []),
    );
  else if (s.question) status.push([{ text: "  △ ", style: "warn" }, { text: say("waitingForYourAnswer"), style: "warn" }, { text: say("yNWorksToo"), style: "muted" }]);
  // A blank line between the transcript and what sits under it.
  const stack = [[], ...status, ...over];

  const bar = s.tabs && s.tabs.length > 1 ? [tabBar(s.tabs, width)] : [];
  // One line for the footer, and one at least for what is above.
  const asked = s.question ? questionBox(s.question, width, rows - 2 - stack.length - bar.length) : null;
  const bottom = asked?.lines ?? input?.lines ?? [];
  const fixed = bottom.length + 1 + stack.length + bar.length;
  const room = Math.max(1, rows - fixed);
  let body: Line[];
  let maxScroll = 0;
  const empty = !s.items.length && !s.panel && !s.viewer;
  if (s.viewer) body = diffViewLines(s.viewer, width, room);
  else if (s.panel) {
    // A key and what it does (an accent column ending in a space): what it does wraps under itself.
    const hangs = (l: Line) => l.length > 1 && l[0].style === "accent" && l[0].text.endsWith(" ") && lineWidth([l[0]]) <= (width - 4) / 2;
    const inner = s.panel.lines.flatMap((l) => (lineWidth(l) <= width - 4 ? [l] : hangs(l) ? wrapSegs(l.slice(1), width - 4, [l[0]]) : wrapSegs(l, width - 4)));
    body = panel([[], [{ text: s.panel.title, style: "bold" }, { text: say("escCloses"), style: "faint" }], [], ...inner, []], width, { bar: "accent" }).slice(0, room);
  } else if (empty) body = welcome(s, width).slice(0, room);
  else {
    const all = transcript(s.items, width, s.tick);
    maxScroll = Math.max(0, all.length - room);
    const scroll = Math.min(s.scroll, maxScroll);
    body = all.slice(Math.max(0, all.length - room - scroll), all.length - scroll);
    if (scroll) body[body.length - 1] = fitLine([{ text: say("belowPgdn", { count: scroll }), style: "warn" }], width);
  }
  const free = Math.max(0, room - body.length);
  const blank = (n: number) => Array.from({ length: n }, (): Line => []);
  // The start screen sits in the middle; the transcript and panels sit at the bottom, over the prompt.
  const top = empty ? [...blank(Math.floor(free / 2)), ...body, ...blank(free - Math.floor(free / 2))] : [...blank(free), ...body];
  const lines = [...bar, ...top, ...stack, ...bottom, footer(s, width)].map((l) => fitLine(l, width));
  if (cursor) cursor = { row: bar.length + top.length + stack.length + cursor.row, col: Math.min(width - 1, cursor.col) };
  return { lines, cursor, maxScroll, hidden: asked?.hidden ?? null };
}
