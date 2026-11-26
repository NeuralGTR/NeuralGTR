/**
 * `ngtr`'s full-screen interface (docs/product/desktop.md#the-full-screen-interface), the pure part: the line
 * editor (a state and a `transition` over key events), and `frame`, which draws a whole screen from the session's
 * items and the editor's state. ngtr.ts reads the keys and writes the frame; nothing here touches the terminal.
 */

import type { AgentItem } from "@/lib/agent/loop";
import type { Mode } from "@/lib/agent/tools";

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

// ---------- the screen ----------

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

/** Wraps text to `width` columns, at spaces where it can; tabs become two spaces. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(1, width);
  const out: string[] = [];
  // eslint-disable-next-line no-control-regex -- colour escapes from tools
  for (const raw of text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\t/g, "  ").split("\n")) {
    let line = "";
    let lw = 0;
    let lastSpace = -1;
    for (const ch of raw) {
      const cw = charWidth(ch);
      if (lw + cw > w) {
        if (lastSpace > 0) {
          out.push(line.slice(0, lastSpace));
          line = line.slice(lastSpace + 1);
          lw = textWidth(line);
        } else {
          out.push(line);
          line = "";
          lw = 0;
        }
        lastSpace = -1;
      }
      if (ch === " ") lastSpace = line.length;
      line += ch;
      lw += cw;
    }
    out.push(line);
  }
  return out;
}

/** A styled line: plain text plus how to draw it. */
export interface Line {
  text: string;
  style?: "dim" | "bold" | "user" | "ok" | "error" | "warn";
}

const argLine = (args: Record<string, unknown>) => String(args.command ?? args.path ?? args.pattern ?? args.url ?? args.query ?? args.from ?? args.description ?? "").replace(/\s+/g, " ");

/** The transcript as lines `width` wide: your messages, the replies, one line per tool call, notes and errors. */
export function transcript(items: readonly AgentItem[], width: number): Line[] {
  const out: Line[] = [];
  const gap = () => out.length && out.at(-1)?.text !== "" && out.push({ text: "" });
  for (const it of items) {
    switch (it.kind) {
      case "user":
        gap();
        if (it.auto) out.push(...wrap(`· ${it.text.replace(/^\(Sent by NeuralGTR Code, not the user\.\)\s*/, "").split("\n")[0]}`, width).map((text) => ({ text, style: "dim" as const })));
        else out.push(...wrap(`› ${it.command ?? it.text}`, width).map((text) => ({ text, style: "user" as const })));
        break;
      case "assistant":
        if (it.reasoning && !it.text) out.push({ text: "  thinking…", style: "dim" });
        if (it.text) {
          gap();
          out.push(...wrap(it.text.trim(), width).map((text) => ({ text })));
        }
        if (it.retry) out.push({ text: `  ${it.retry}`, style: "warn" });
        break;
      case "tool": {
        const mark = { done: "✓", error: "✗", denied: "–", stopped: "–", waiting: "?", running: "…" }[it.status] ?? "·";
        const style = it.status === "error" ? "error" : it.status === "waiting" ? "warn" : it.status === "done" ? "ok" : "dim";
        const why = it.status === "error" ? `: ${it.output.split("\n")[0]}` : it.status === "denied" ? " (denied)" : it.status === "waiting" ? " (asks you)" : "";
        const head = wrap(`  ${mark} ${it.name} ${argLine(it.args)}${why}`, width)[0];
        out.push({ text: head.length < `  ${mark} ${it.name} ${argLine(it.args)}${why}`.length ? `${head.slice(0, Math.max(0, head.length - 1))}…` : head, style });
        break;
      }
      case "plan":
        gap();
        out.push({ text: "Plan:", style: "bold" }, ...wrap(it.plan, width).map((text) => ({ text })));
        break;
      case "compaction":
        out.push({ text: `  · ${it.status === "running" ? "Summing up the session so far…" : it.status === "done" ? "Earlier work summed up" : "Couldn't sum up the session"}`, style: "dim" });
        break;
      case "error":
        gap();
        out.push(...wrap(it.text, width).map((text) => ({ text, style: "error" as const })));
        break;
      case "checkpoint":
        break;
    }
  }
  return out;
}

export interface Screen {
  project: string;
  model: string;
  mode: Mode;
  sandbox: boolean;
  items: readonly AgentItem[];
  editor: Editor;
  /** Working, waiting for an answer, or idle. */
  status: "idle" | "working" | { ask: string };
  /** Lines scrolled up from the bottom of the transcript. */
  scroll: number;
  /** A short note under the box (an error, a hint), or null. */
  note: string | null;
}

const SGR: Record<NonNullable<Line["style"]>, string> = { dim: "2", bold: "1", user: "1;36", ok: "32", error: "31", warn: "33" };
const paint = (l: Line) => (l.style ? `\x1b[${SGR[l.style]}m${l.text}\x1b[0m` : l.text);

/** Cuts a line to `width` columns. */
const fit = (s: string, width: number) => {
  let w = 0;
  let out = "";
  for (const ch of s) {
    const cw = charWidth(ch);
    if (w + cw > width) break;
    out += ch;
    w += cw;
  }
  return out;
};

/**
 * One whole screen, `rows` lines of at most `cols` columns: the header, the transcript (its bottom, or scrolled), the
 * status line, the input box with the cursor, and the key hints. Returns the lines (with colour codes) and where the
 * cursor goes (0-based row and column). `maxScroll` is how far up the transcript can go.
 */
export function frame(s: Screen, cols: number, rows: number): { lines: string[]; cursor: { row: number; col: number }; maxScroll: number } {
  const width = Math.max(10, cols);
  const header: Line = { text: fit(`ngtr · ${s.project} · ${s.model} · ${s.mode}${s.sandbox ? " · sandbox" : ""}`, width), style: "bold" };
  // The input: a prompt, then the text wrapped; the cursor where it is in that text.
  const prompt = typeof s.status === "object" ? `Allow ${s.status.ask}? [y]es [a]lways [n]o ` : "› ";
  const boxText = typeof s.status === "object" ? prompt : prompt + s.editor.text;
  const full = hardWrap(boxText, width - 1);
  const box = full.slice(-6);
  const before = typeof s.status === "object" ? prompt : prompt + s.editor.text.slice(0, s.editor.cursor);
  const beforeLines = hardWrap(before, width - 1);
  const cursorLine = Math.max(0, Math.min(box.length - 1, beforeLines.length - 1 - (full.length - box.length)));
  const statusText = s.status === "working" ? "Working… (Esc stops)" : typeof s.status === "object" ? "Waiting for your answer" : "";
  const hints = s.note ?? (s.status === "idle" ? "Enter sends · ↑↓ history · PgUp/PgDn scroll · Shift+Tab mode · Ctrl+D quits" : "");
  const fixed = 1 + 1 + box.length + 1 + 1; // header, status, box, rule, hints
  const room = Math.max(1, rows - fixed);
  const all = transcript(s.items, width);
  const maxScroll = Math.max(0, all.length - room);
  const scroll = Math.min(s.scroll, maxScroll);
  const shown = all.slice(Math.max(0, all.length - room - scroll), all.length - scroll);
  const pad = Array.from({ length: room - shown.length }, () => ({ text: "" }) as Line);
  const lines = [
    paint(header),
    ...[...pad, ...shown].map((l) => paint({ ...l, text: fit(l.text, width) })),
    paint({ text: fit(scroll ? `${statusText}  ↓ ${scroll} more lines` : statusText, width), style: s.status === "working" ? "dim" : "warn" }),
    paint({ text: "─".repeat(width), style: "dim" }),
    ...box.map((t) => fit(t, width)),
    paint({ text: fit(hints, width), style: s.note ? "warn" : "dim" }),
  ];
  const row = 1 + room + 2 + cursorLine;
  return { lines, cursor: { row, col: Math.min(width - 1, textWidth(beforeLines.at(-1) ?? "")) }, maxScroll };
}
