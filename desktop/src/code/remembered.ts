/**
 * Questions the user asked not to be asked again (docs/product/code.md#remembered-approvals): folders computer
 * access may read, exact commands and files it may run and write, the desktop extras (open a link, the clipboard, a
 * screenshot) and MCP tools in chats. Kept in the
 * main process, in the app's own data (never a project's `.neuralgtr/`), and listed in Settings → Chat → Allowed
 * without asking, where each can be removed. A terminal command is remembered only as that exact text in that folder,
 * and a write only to that exact file (owner, 2026-12-10): any other command or file still asks.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app } from "../app-host/system.js";

import { REMEMBERED_FILE } from "./rules.js";

export interface Remembered {
  /** Folders `read_computer_file` and `list_computer_dir` read without asking, subfolders included. */
  folders: string[];
  /** `extra:<tool>` for the desktop extras, `mcp:<tool>` for an MCP tool in chats. */
  tools: string[];
  /** `run_terminal` runs these exact commands in these folders without asking; `keys`: with the credentials tick. */
  commands: RememberedCommand[];
  /** `write_computer_file` writes these exact files without asking. */
  files: string[];
}

export interface RememberedCommand {
  command: string;
  cwd: string;
  keys: boolean;
}

/** The desktop extras whose question offers "Don't ask again". */
export const REMEMBERABLE_EXTRAS: ReadonlySet<string> = new Set(["open_url", "read_clipboard", "write_clipboard", "take_screenshot"]);

const file = () => path.join(app.getPath("userData"), REMEMBERED_FILE);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 4096).slice(0, 500) : []);

const commands = (v: unknown): RememberedCommand[] =>
  (Array.isArray(v) ? v : [])
    .filter((c): c is RememberedCommand => {
      const x = c as Partial<RememberedCommand> | null;
      return !!x && typeof x.command === "string" && x.command.length > 0 && x.command.length < 4096 && typeof x.cwd === "string" && path.isAbsolute(x.cwd);
    })
    .map((c) => ({ command: c.command, cwd: c.cwd, keys: c.keys === true }))
    .slice(0, 500);

export function loadRemembered(): Remembered {
  try {
    const v = JSON.parse(readFileSync(file(), "utf8")) as Partial<Remembered>;
    return {
      folders: strings(v.folders).filter((f) => path.isAbsolute(f)),
      tools: strings(v.tools).filter((t) => /^(extra|mcp):/.test(t)),
      commands: commands(v.commands),
      files: strings(v.files).filter((f) => path.isAbsolute(f)),
    };
  } catch {
    return { folders: [], tools: [], commands: [], files: [] };
  }
}

/** The remembered entry for running `command` in `cwd`, if any: exact text, exact folder. */
export const rememberedCommand = (r: Remembered, command: string, cwd: string) => r.commands.find((c) => c.command === command && c.cwd === cwd);

export function saveRemembered(r: Remembered): void {
  writeFileSync(file(), JSON.stringify(r), { mode: 0o600 });
}
