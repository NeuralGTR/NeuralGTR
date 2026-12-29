/**
 * What `ngtr launch` shows (docs/product/local-models.md#starting-a-coding-tool-on-your-local-models): the tools it can
 * start, the installed ones first, what each is, the model it would get or how to get the tool. Without a tool named it
 * is a list to pick from with the arrow keys (`pickTool`); `--list` prints the same lines. The lines and the keys are
 * plain functions, tested on their own.
 */

import readline from "node:readline";

import { launchCommandOf, type Tool } from "@/lib/models/launch-tools";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";
import { colorDepth, fitLine, paint, pickTheme, textWidth, type Key, type Line } from "./tui.js";

const say = translator("ngtr.launch", ngtrLocale);
const tell = translator("localModels.launchTools", ngtrLocale);

export interface Entry {
  tool: Tool;
  installed: boolean;
  /** The model it would get, as shown; null while the models aren't known. */
  model: string | null;
}

/** Installed first, each part in the order of the table. */
export const ordered = (entries: Entry[]) => [...entries.filter((e) => e.installed), ...entries.filter((e) => !e.installed)];

const pad = (s: string, width: number) => s + " ".repeat(Math.max(1, width - textWidth(s)));

/**
 * The list as lines at most `width` wide. `selected` is the entry the arrow keys are on (its details are under the
 * list), or null for a printed list, where a missing tool says how to get it right away. `at` is the selected line.
 */
export function toolLines(entries: Entry[], status: string, selected: number | null, width: number): { lines: Line[]; at: number } {
  const lines: Line[] = [[{ text: say("pickerTitle"), style: "bold" }], [{ text: status, style: "muted" }]];
  let at = 0;
  let part: boolean | null = null;
  const ids = Math.max(...entries.map((e) => e.tool.id.length)) + 2;
  const names = Math.max(...entries.map((e) => textWidth(e.tool.name))) + 2;
  const abouts = entries.map((e) => tell("about", { tool: e.tool.id }));
  // The models line up on a terminal wide enough; on a narrower one each follows its tool's words.
  const column = Math.max(...abouts.map(textWidth));
  const wide = 2 + (selected === null ? ids : 0) + names + column + 16 <= width;
  entries.forEach((e, i) => {
    if (e.installed !== part) {
      part = e.installed;
      lines.push([], [{ text: part ? say("installed") : say("notInstalled"), style: "accent" }]);
    }
    const on = i === selected;
    if (on) at = lines.length;
    lines.push([
      { text: on ? "❯ " : "  ", style: "accent" },
      ...(selected === null ? [{ text: pad(e.tool.id, ids) }] : []),
      { text: pad(e.tool.name, names), style: on ? "bold" : undefined },
      { text: abouts[i], style: "muted" },
      ...(e.installed && e.model ? [{ text: `${" ".repeat(wide ? column - textWidth(abouts[i]) : 0)}  ${e.model}` }] : []),
    ]);
    if (selected === null && !e.installed) lines.push([{ text: `    ${say("getIt", { install: e.tool.install })}`, style: "faint" }]);
  });
  const picked = selected === null ? null : entries[selected];
  if (picked) {
    lines.push([], [{ text: picked.installed ? say("runs", { command: launchCommandOf(picked.tool, tell("task")) }) : say("getIt", { install: picked.tool.install }) }], [{ text: say("pickerKeys"), style: "faint" }]);
  }
  return { lines: lines.map((l) => fitLine(l, width)), at };
}

/** The lines a screen of `rows` has room for: the last three (the details and the keys) always, the rest around `at`. */
export function onScreen(lines: Line[], at: number, rows: number): Line[] {
  if (lines.length <= rows) return lines;
  const foot = lines.slice(-3);
  const room = Math.max(1, rows - foot.length);
  const from = Math.max(0, Math.min(at - Math.floor(room / 2), lines.length - foot.length - room));
  return [...lines.slice(from, from + room), ...foot];
}

/** What a key does: another entry, take the one it is on, leave, or nothing. */
export function pickerKey(key: Key, selected: number, count: number): number | "take" | "leave" | null {
  if (key.name === "escape" || key.name === "q" || (key.ctrl && (key.name === "c" || key.name === "d"))) return "leave";
  if (key.name === "return" || key.name === "enter") return "take";
  if (key.name === "up" || key.name === "k" || (key.name === "tab" && key.shift)) return (selected + count - 1) % count;
  if (key.name === "down" || key.name === "j" || key.name === "tab") return (selected + 1) % count;
  if (key.name === "home") return 0;
  if (key.name === "end") return count - 1;
  return null;
}

/** Text ready to write: in colour only on a terminal that shows it. */
export const painted = (lines: Line[], terminal: boolean) => {
  const colors = { depth: terminal ? colorDepth(process.env) : ("none" as const), theme: pickTheme(process.env, null) };
  return lines.map((l) => (terminal ? paint(l, colors) : l.map((s) => s.text).join("")).trimEnd());
};

/** Can the list be shown and answered here? */
export const canPick = () => !!process.stdin.isTTY && !!process.stderr.isTTY && process.env.TERM !== "dumb";

/** Shows the list on a screen of its own until one is taken; null when the user leaves. */
export function pickTool(entries: Entry[], status: string): Promise<Entry | null> {
  const { stdin, stderr } = process;
  let selected = 0;
  const draw = () => {
    const { lines, at } = toolLines(entries, status, selected, Math.max(20, (stderr.columns || 80) - 1));
    stderr.write(`\x1b[H\x1b[2J${painted(onScreen(lines, at, Math.max(5, (stderr.rows || 24) - 1)), true).join("\r\n")}`);
  };
  return new Promise((resolve) => {
    const done = (entry: Entry | null) => {
      stdin.off("keypress", onKey);
      stderr.off("resize", draw);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write("\x1b[?25h\x1b[?1049l");
      resolve(entry);
    };
    const onKey = (_typed: string | undefined, key: Key) => {
      const next = pickerKey(key, selected, entries.length);
      if (next === "leave") return done(null);
      if (next === "take") return done(entries[selected]);
      if (next === null) return;
      selected = next;
      draw();
    };
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("keypress", onKey);
    stderr.on("resize", draw);
    stderr.write("\x1b[?1049h\x1b[?25l");
    draw();
  });
}
