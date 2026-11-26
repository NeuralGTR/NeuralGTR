/**
 * Hooks for NeuralGTR Code (docs/product/desktop.md#hooks): commands that run before a tool call, after one, or
 * when the agent ends its turn, e.g. format or lint after every edit, block some commands, run the tests before
 * the agent says it is done.
 *
 * - Yours: `~/.neuralgtr/hooks.json` (made in Settings → Code), for every project.
 * - The project's: `.neuralgtr/hooks.json`. They come from the repo, so they run only after the user approved
 *   that exact file in a native dialog (host.ts); a changed file is asked about again.
 *
 * Every hook runs like the agent's own commands: in the sandbox, in the project folder, with `commandEnv`
 * (no app secrets) and the project's network setting. Nothing here widens what a command may do.
 */

import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ToolError, clip, commandEnv, seatbeltProfile } from "./rules.js";
import { extraWrite, run, sandboxAvailable, tempDirs, type Project, type RunResult } from "./tools.js";

export type HookEvent = "before_tool" | "after_tool" | "turn_end";
export const HOOK_EVENTS: readonly HookEvent[] = ["before_tool", "after_tool", "turn_end"];

export interface Hook {
  event: HookEvent;
  /** Tool names this hook is for (`*` wildcards allowed, e.g. `git_*`); every tool when empty. Not used by turn_end. */
  tools?: string[];
  command: string;
  /** Seconds before the hook is stopped (default 60, at most 600). */
  timeout?: number;
}

export const MAX_HOOKS = 30;
const MAX_COMMAND = 2000;

/**
 * Hooks from a hooks.json text: `{"hooks": [...]}` (or a bare list). Throws a ToolError naming the first
 * problem, so a broken file is reported instead of half-used.
 */
export function parseHooks(text: string): Hook[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ToolError("hooks.json is not valid JSON.");
  }
  const list = Array.isArray(v) ? v : v && typeof v === "object" ? (v as { hooks?: unknown }).hooks : undefined;
  if (!Array.isArray(list)) throw new ToolError('hooks.json needs a "hooks" list.');
  if (list.length > MAX_HOOKS) throw new ToolError(`At most ${MAX_HOOKS} hooks.`);
  return list.map((h, i) => {
    const n = `Hook ${i + 1}`;
    if (!h || typeof h !== "object") throw new ToolError(`${n} must be an object.`);
    const o = h as Record<string, unknown>;
    if (!HOOK_EVENTS.includes(o.event as HookEvent)) throw new ToolError(`${n}: event must be one of ${HOOK_EVENTS.join(", ")}.`);
    if (typeof o.command !== "string" || !o.command.trim()) throw new ToolError(`${n}: command is empty.`);
    if (o.command.length > MAX_COMMAND) throw new ToolError(`${n}: command is too long.`);
    if (o.tools !== undefined && (!Array.isArray(o.tools) || o.tools.some((t) => typeof t !== "string" || !/^[\w*-]{1,64}$/.test(t))))
      throw new ToolError(`${n}: tools must be a list of tool names.`);
    if (o.timeout !== undefined && (typeof o.timeout !== "number" || !Number.isFinite(o.timeout) || o.timeout <= 0)) throw new ToolError(`${n}: timeout must be a number of seconds.`);
    const hook: Hook = { event: o.event as HookEvent, command: o.command.trim() };
    if (Array.isArray(o.tools) && o.tools.length) hook.tools = o.tools as string[];
    if (typeof o.timeout === "number") hook.timeout = Math.min(600, Math.max(1, Math.round(o.timeout)));
    return hook;
  });
}

/** The file text for a list of hooks (Settings → Code saves yours with it). */
export const hooksJson = (hooks: Hook[]) => `${JSON.stringify({ hooks }, null, 2)}\n`;

const wildcard = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);

/** Whether `hook` runs for this event and tool. */
export function hookMatches(hook: Hook, event: HookEvent, tool?: string): boolean {
  if (hook.event !== event) return false;
  if (event === "turn_end" || !hook.tools?.length) return true;
  return !!tool && hook.tools.some((t) => wildcard(t, tool));
}

/** The file a tool call is about (relative to the project), for `$NEURALGTR_FILE`. */
export function hookFile(args: Record<string, unknown>): string {
  for (const k of ["path", "to", "from"]) if (typeof args[k] === "string" && args[k]) return args[k] as string;
  return "";
}

/** The environment of a hook: a command's (commandEnv) plus what the hook is about. */
export function hookEnv(base: Record<string, string>, p: { root: string }, event: HookEvent, tool = "", file = ""): Record<string, string> {
  return {
    ...base,
    NEURALGTR_HOOK_EVENT: event,
    NEURALGTR_TOOL: tool,
    NEURALGTR_FILE: file,
    NEURALGTR_FILE_ABS: file ? path.resolve(p.root, file) : "",
    NEURALGTR_PROJECT_DIR: p.root,
  };
}

/** A hash of a project hooks file, what the user approves. */
export const hooksHash = (text: string) => createHash("sha256").update(text).digest("hex");

export const userHooksPath = (home = os.homedir()) => path.join(home, ".neuralgtr", "hooks.json");
export const projectHooksPath = (root: string) => path.join(root, ".neuralgtr", "hooks.json");

export interface HookFiles {
  user: Hook[];
  userError?: string;
  /** The project's file, when it has one: its hooks (or the problem with it), text and hash. */
  project: { hooks: Hook[]; error?: string; text: string; hash: string } | null;
}

async function readHooks(file: string): Promise<{ text: string; hooks: Hook[]; error?: string } | null> {
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) return null;
  if (text.length > 100_000) return { text: "", hooks: [], error: "hooks.json is too big." };
  try {
    return { text, hooks: parseHooks(text) };
  } catch (e) {
    return { text, hooks: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/** Both hooks files, read fresh (edits apply to the next tool call). */
export async function loadHooks(root: string | null, home = os.homedir()): Promise<HookFiles> {
  const user = await readHooks(userHooksPath(home));
  const project = root ? await readHooks(projectHooksPath(root)) : null;
  return {
    user: user?.hooks ?? [],
    ...(user?.error ? { userError: user.error } : {}),
    project: project ? { ...project, hash: hooksHash(project.text) } : null,
  };
}

export interface HookRun {
  hook: Hook;
  code: number | null;
  output: string;
  timedOut: boolean;
}

/** Runs one hook in the project's sandbox, the JSON `payload` on its stdin. */
export async function runHook(p: Project, hook: Hook, event: HookEvent, payload: Record<string, unknown>, signal?: AbortSignal): Promise<HookRun> {
  const realRoot = await realpath(p.root);
  const tool = typeof payload.tool === "string" ? payload.tool : "";
  const args = (payload.args && typeof payload.args === "object" ? payload.args : {}) as Record<string, unknown>;
  const env = hookEnv(commandEnv(process.env, realRoot), { root: realRoot }, event, tool, hookFile(args));
  const timeoutMs = (hook.timeout ?? 60) * 1000;
  const input = JSON.stringify({ event, ...payload });
  let r: RunResult;
  if (sandboxAvailable()) {
    const profile = seatbeltProfile({ root: realRoot, home: os.homedir(), tmp: await tempDirs(), network: p.network, write: extraWrite(p) });
    r = await run("/usr/bin/sandbox-exec", ["-p", profile, "/bin/bash", "-c", hook.command], { cwd: realRoot, env, timeoutMs, signal, input });
  } else {
    r = await run(process.platform === "win32" ? "cmd.exe" : "/bin/bash", process.platform === "win32" ? ["/d", "/s", "/c", hook.command] : ["-c", hook.command], {
      cwd: realRoot,
      env,
      timeoutMs,
      signal,
      input,
    });
  }
  return { hook, code: r.timedOut ? null : r.code, output: clip([r.stdout.trim(), r.stderr.trim()].filter(Boolean).join("\n"), 8000), timedOut: r.timedOut };
}

/** How a hook's result reads in a tool result or a message to the agent. */
export function hookNote(r: HookRun): string {
  const status = r.timedOut ? `timed out after ${r.hook.timeout ?? 60} s` : `exited ${r.code}`;
  return `[${r.hook.event} hook \`${r.hook.command.slice(0, 200)}\` ${status}]${r.output ? `\n${r.output}` : ""}`;
}

/** Exit code 2 means "stop": a before_tool hook blocks the call, a turn_end hook sends the agent back to work. */
export const blocks = (r: HookRun) => r.code === 2;
