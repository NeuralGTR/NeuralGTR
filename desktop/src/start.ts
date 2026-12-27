/**
 * The one way the app and `ngtr` start other programs (docs/operations/security.md#starting-programs). Nothing else
 * imports `node:child_process`, which the linter checks, so what is guaranteed here holds everywhere:
 *
 * - on Windows, a program started by its name comes from PATH, never from the folder it starts in;
 * - git starts only with its guards (`gitArgs`).
 */

/* eslint-disable @typescript-eslint/no-restricted-imports -- the one place */
import * as cp from "node:child_process";
import { lstatSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export type { ChildProcess, ChildProcessWithoutNullStreams, ExecFileSyncOptionsWithStringEncoding } from "node:child_process";

/** For cmd.exe, and for what a program starts by name in its turn: Windows leaves out the current folder then. */
export const NOT_FROM_HERE: Record<string, string> = process.platform === "win32" ? { NoDefaultCurrentDirectoryInExePath: "1" } : {};

/** A file, or a link that can't be followed here: Windows starts the aliases of Store apps (pwsh, python) that way. */
const isFile = (file: string): boolean => {
  for (const look of [statSync, lstatSync])
    try {
      return !look(file).isDirectory();
    } catch {
      // The next one, or it isn't there.
    }
  return false;
};

/** As Node hands it on: of names that differ only in case, the first in order counts. */
const variable = (env: NodeJS.ProcessEnv, name: string) => Object.entries(env).sort(([a], [b]) => (a < b ? -1 : 1)).find(([k, v]) => k.toLowerCase() === name && v !== undefined)?.[1];

/**
 * The full path of a program on Windows, whose own search begins in the folder the program starts in. A path stays as
 * it is; a name that PATH doesn't have is looked for in the system's own folder, so starting it fails like any missing program.
 */
export function programFile(name: string, env: NodeJS.ProcessEnv, there: (file: string) => boolean = isFile): string {
  if (/[\\/:]/.test(name)) return name;
  const names = /\.(com|exe)$/i.test(name) ? [name] : [`${name}.com`, `${name}.exe`];
  for (const entry of (variable(env, "path") ?? "").split(";")) {
    const dir = entry.trim().replace(/^["']|["']$/g, "");
    if (!/^([a-z]:[\\/]|\\\\)/i.test(dir)) continue;
    const found = names.map((n) => path.win32.join(dir, n)).find(there);
    if (found) return found;
  }
  return path.win32.join(variable(env, "systemroot") ?? "C:\\Windows", "System32", name);
}

const GUARD = ["-c", "core.fsmonitor=false"];

/**
 * git's arguments behind its guards: it starts no monitor that a repository's settings name. Without `hooks` none run:
 * they are looked for below a file, where there can be none.
 */
export const gitArgs = (args: readonly string[], o: { hooks?: boolean } = {}): string[] => [
  ...GUARD,
  ...(o.hooks === false ? ["-c", `core.hooksPath=${path.join(process.execPath, "none")}`] : []),
  ...args,
];

type Rest = unknown[];

/** What is really started for a program and the rest of what a start is given. */
function checked(file: string, rest: Rest): [string, ...Rest] {
  if (rest[0] === undefined) rest = [[], ...rest.slice(1)];
  const args = Array.isArray(rest[0]) ? (rest[0] as string[]) : [];
  if (/(^|[\\/])git(\.exe)?$/i.test(file) && !GUARD.every((a, i) => args[i] === a)) throw new Error("git is started with its guards only (gitArgs in start.ts).");
  if (process.platform !== "win32") return [file, ...rest];
  const at = Array.isArray(rest[0]) ? 1 : 0;
  const given = rest[at] && typeof rest[at] === "object" ? (rest[at] as cp.SpawnOptions) : null;
  const env = given?.env ?? process.env;
  if (!given?.shell) return [programFile(file, variable(env, "path") === undefined ? process.env : env), ...rest];
  const shell = typeof given.shell === "string" ? programFile(given.shell, env) : given.shell;
  return [file, ...rest.slice(0, at), { ...given, shell, env: { ...env, ...NOT_FROM_HERE } }, ...rest.slice(at + 1)];
}

/** One of Node's own, which starts only what was checked. */
const only = <F>(start: F): F => ((file: string, ...rest: Rest) => (start as (...a: unknown[]) => unknown)(...checked(file, rest))) as F;

export const spawn = only(cp.spawn);
export const spawnSync = only(cp.spawnSync);
/** With Node's own way to await it, which gives `{ stdout, stderr }`. */
export const execFile = Object.assign(only(cp.execFile), { [promisify.custom]: only(promisify(cp.execFile)) }) as typeof cp.execFile;
export const execFileSync = only(cp.execFileSync);
/** Another process of this program itself, never looked up. */
export const fork = cp.fork;
