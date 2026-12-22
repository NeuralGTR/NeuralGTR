/**
 * The fixed command of an automation (docs/product/code.md#automations-that-run-a-command). It runs with no one at the
 * computer, so the user approves that exact command once, in a native dialog, when the automation is saved; what is kept
 * (trust.ts, in the app's own data) is a hash of the command, its folder and whether the sandbox was on. A run whose
 * hash isn't that one is refused: another command, a moved folder, or a sandbox turned off since then.
 *
 * A script (docs/product/code.md#automations-that-run-a-script) is a file of the project, approved the same way by its
 * content. What runs is the text that was read and checked, never the file read a second time, so nothing can be put in
 * its place in between.
 */

import { createHash } from "node:crypto";
import { mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { scriptInterpreter } from "@/lib/agent/automations";

import { ToolError, isInside } from "./rules.js";

export interface AutomationCommand {
  automation: string;
  /** The project's id and folder; a run in a worktree is still the project's. */
  project: string;
  root: string;
  /** The command, or the script's whole text. */
  command: string;
  /** The script's path in the project. */
  script?: string;
}

export const MAX_AUTOMATION_COMMAND = 4000;
const MAX_SCRIPT_BYTES = 64_000;
// eslint-disable-next-line no-control-regex -- what a dialog doesn't show, or shows in another order
const HIDDEN = /[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

/** What the user sees is all there is: no control characters that a dialog would hide, one command text, not too long. */
export function commandProblem(command: unknown): string | null {
  if (typeof command !== "string" || !command.trim()) return "The command is empty.";
  if (command.length > MAX_AUTOMATION_COMMAND) return `The command is too long to approve (at most ${MAX_AUTOMATION_COMMAND} characters). Put it in a script file and run that.`;
  if (HIDDEN.test(command)) return "The command has invisible characters. Type it again.";
  return null;
}

export const approvalHash = (c: AutomationCommand, sandboxed: boolean): string =>
  createHash("sha256").update(JSON.stringify([c.automation, c.project, c.root, c.command, sandboxed, ...(c.script === undefined ? [] : ["script", c.script])])).digest("hex");

/** The approvals that let it run now: the same, or one given for running it without the sandbox when it is on now. */
export const enoughFor = (c: AutomationCommand, sandboxed: boolean): string[] => [approvalHash(c, sandboxed), ...(sandboxed ? [approvalHash(c, false)] : [])];

/** A script of the project as it is now: its path in the project and its text. Refused when it can't be shown as it is. */
export async function readScript(root: string, file: unknown): Promise<{ script: string; text: string }> {
  if (typeof file !== "string" || !file || file.length > 500 || HIDDEN.test(file) || /[\t\n]/.test(file)) throw new ToolError("Name the script by its path in the project.");
  if (!scriptInterpreter(file)) throw new ToolError("This kind of file can't run as a script. Use .sh, .js, .mjs, .cjs, .py, or on Windows .ps1, .cmd or .bat.");
  const abs = path.resolve(root, file);
  const gone = () => new ToolError(`There is no script ${file} in the project.`);
  const [realRoot, real] = await Promise.all([realpath(root), realpath(abs)]).catch(() => {
    throw gone();
  });
  if (!isInside(root, abs) || !isInside(realRoot, real)) throw new ToolError(`${file} is outside the project.`);
  const f = await open(real, "r");
  try {
    const s = await f.stat();
    if (!s.isFile()) throw gone();
    if (s.size > MAX_SCRIPT_BYTES) throw new ToolError(`${file} is too long to approve (at most ${MAX_SCRIPT_BYTES / 1000} KB).`);
    const bytes = await f.readFile();
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes).replace(/\r\n/g, "\n");
    } catch {
      throw new ToolError(`${file} isn't a text file.`);
    }
    if (!text.trim()) throw new ToolError(`${file} is empty.`);
    if (HIDDEN.test(text)) throw new ToolError(`${file} has invisible characters, so it can't be shown as it is. Remove them first.`);
    return { script: path.relative(root, abs).split(path.sep).join("/"), text };
  } finally {
    await f.close();
  }
}

const NODE = { ".mjs": "node --input-type=module -", ".cjs": "node --input-type=commonjs -" } as Record<string, string>;

/**
 * The command that runs a script's checked text from the project's folder, so its imports and paths are looked up there.
 * bash gets the text itself, and hands it to Node and Python; cmd.exe can't, so there it is a new file in the temp
 * folder, removed by `done`.
 */
export async function scriptRun(script: string, text: string, platform: NodeJS.Platform): Promise<{ command: string; done: () => Promise<void> }> {
  const with_ = scriptInterpreter(script);
  const ext = path.extname(script).toLowerCase();
  const reads = with_ === "node" ? (NODE[ext] ?? "node -") : with_ === "python3" ? "python3 -" : null;
  if (platform !== "win32") {
    if (with_ === "powershell" || with_ === "cmd") throw new ToolError(`${script} runs only on Windows.`);
    // An end mark no line of the text is, so the text can't end early and go on as commands.
    const mark = `NGTR_${createHash("sha256").update(text).digest("hex")}`;
    return { command: reads ? `${reads} <<'${mark}'\n${text.replace(/\n$/, "")}\n${mark}` : text, done: async () => undefined };
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "neuralgtr-script-"));
  const file = path.join(dir, `script${ext}`);
  await writeFile(file, with_ === "cmd" ? text.replace(/\n/g, "\r\n") : text, { mode: 0o600 });
  const run = reads ? `${reads.replace("python3", "python")} < "${file}"` : with_ === "powershell" ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${file}"` : with_ === "cmd" ? `call "${file}"` : `bash "${file}"`;
  return { command: run, done: () => rm(dir, { recursive: true, force: true }) };
}

/** What a dialog can show whole: more than this may be cut or run off the screen, so it is read elsewhere first. */
export const fitsDialog = (text: string): boolean => text.length <= 3000 && text.split("\n").length <= 40;
