/**
 * Computer access (docs/product/desktop.md#computer-access): a command in the terminal, or a file or folder
 * anywhere on the computer, for a Code session or a chat that turned it on. host.ts asks the user in a native
 * dialog before each call runs; this file only does the work, within computerPath / isPrivatePath (secrets are
 * never read or written) and, for commands on macOS and Linux, computerPolicy (secrets stay blocked unless the user
 * allowed this one command to use them).
 */

import { existsSync } from "node:fs";
import { mkdir, readdir, realpath, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ToolError, WHOLE_OUTPUT, clip, commandEnv, computerPath, computerPolicy, isPrivatePath, numberLines } from "./rules.js";
import { direct, readText, run, sandboxArgv, sandboxCovers, shellCommand, type ToolResult } from "./tools.js";

export const COMPUTER_TOOLS = new Set(["run_terminal", "read_computer_file", "list_computer_dir", "write_computer_file", "open_url", "read_clipboard", "write_clipboard", "take_screenshot", "notify"]);

/** The path a call acts on (the command's folder for run_terminal), checked; symlinks are followed before the secrets check. */
export async function computerTarget(name: string, a: Record<string, unknown>, fallbackCwd: string): Promise<string> {
  const home = os.homedir();
  const abs = name === "run_terminal" ? (a.cwd ? computerPath(a.cwd, home) : fallbackCwd) : computerPath(a.path, home);
  const real = await realpath(abs).catch(async () => path.join(await realpath(path.dirname(abs)).catch(() => path.dirname(abs)), path.basename(abs)));
  const realHome = await realpath(home).catch(() => home);
  if (isPrivatePath(abs, home) || isPrivatePath(real, realHome)) throw new ToolError(`${abs} holds keys or credentials, so it can't be used from here.`);
  return abs;
}

export async function runComputerTool(name: string, a: Record<string, unknown>, target: string, opts: { credentials: boolean; signal: AbortSignal }): Promise<ToolResult> {
  switch (name) {
    case "read_computer_file": {
      const text = await readText(target);
      return { output: text ? numberLines(text, Number(a.offset) || 1, Number(a.limit) || 2000) : "(empty file)" };
    }
    case "list_computer_dir": {
      const entries = await readdir(target, { withFileTypes: true }).catch(() => {
        throw new ToolError(`No such folder: ${target}`);
      });
      const lines = entries
        .filter((e) => e.name !== ".DS_Store" && !isPrivatePath(path.join(target, e.name), os.homedir()))
        .sort((x, y) => Number(y.isDirectory()) - Number(x.isDirectory()) || x.name.localeCompare(y.name))
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
      return { output: clip(lines.join("\n") || "(empty folder)", 20_000) };
    }
    case "write_computer_file": {
      if (typeof a.content !== "string") throw new ToolError("content must be text.");
      if ((await stat(target).catch(() => null))?.isDirectory()) throw new ToolError(`${target} is a folder.`);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, a.content);
      return { output: `Wrote ${target} (${a.content.split("\n").length} lines).` };
    }
    case "run_terminal": {
      const command = String(a.command ?? "");
      if (!command.trim()) throw new ToolError("command is empty.");
      if (!(await stat(target).catch(() => null))?.isDirectory()) throw new ToolError(`No such folder: ${target}`);
      const timeoutMs = Math.min(Math.max(Number(a.timeout_ms) || 120_000, 1000), 600_000);
      const env = commandEnv(process.env, target);
      // zsh where there is one (macOS's own shell), else bash; cmd.exe on Windows.
      const argv = process.platform !== "win32" && existsSync("/bin/zsh") ? ["/bin/zsh", "-c", command] : shellCommand(command);
      const policy = computerPolicy(os.homedir());
      const [cmd, args, verbatim]: [string, string[], boolean] = sandboxCovers(policy) && !opts.credentials ? [...sandboxArgv(policy, argv), false] : direct(argv);
      const r = await run(cmd, args, { cwd: target, env, timeoutMs, signal: opts.signal, verbatim });
      const parts = [r.stdout.trimEnd(), r.stderr.trimEnd() ? `[stderr]\n${r.stderr.trimEnd()}` : ""].filter(Boolean);
      const status = r.timedOut ? `[timed out after ${Math.round(timeoutMs / 1000)} s]` : `[exit code ${r.code}]`;
      return { output: clip(`${parts.join("\n") || "(no output)"}\n${status}`, WHOLE_OUTPUT), exitCode: r.code ?? -1 };
    }
    default:
      throw new ToolError(`Unknown tool ${name}.`);
  }
}
