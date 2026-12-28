/**
 * The one way the app and `ngtr` start other programs (docs/operations/security.md#starting-programs). Nothing else
 * imports `node:child_process`, which the linter checks, so what is guaranteed here holds everywhere:
 *
 * - on Windows, a program started by its name comes from PATH, never from the folder it starts in;
 * - on Windows, a `.cmd` or `.bat` file gets its path and arguments as they are, whatever characters are in them;
 * - on Windows, Windows PowerShell loads its own modules, also when PowerShell 7 started the app or `ngtr`;
 * - git starts only with its guards (`gitArgs`).
 */

/* eslint-disable @typescript-eslint/no-restricted-imports -- the one place */
import * as cp from "node:child_process";
import { lstatSync, readFileSync, statSync } from "node:fs";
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
  const names = /\.(com|exe|cmd|bat)$/i.test(name) ? [name] : [`${name}.com`, `${name}.exe`];
  for (const entry of (variable(env, "path") ?? "").split(";")) {
    const dir = entry.trim().replace(/^["']|["']$/g, "");
    if (!/^([a-z]:[\\/]|\\\\)/i.test(dir)) continue;
    const found = names.map((n) => path.win32.join(dir, n)).find(there);
    if (found) return found;
  }
  return path.win32.join(variable(env, "systemroot") ?? "C:\\Windows", "System32", name);
}

/**
 * What npm's `.cmd` for an installed program starts: Node with the program's script, both by path. Another program and
 * its arguments come back as they are. cmd.exe is left out this way, and npm's file can't cope with an `&` in its path.
 */
export function withoutShim(file: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): [string, ...string[]] {
  const as: [string, ...string[]] = [file, ...args];
  if (!/\.cmd$/i.test(file)) return as;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return as;
  }
  // One that sets variables for the program (`@SET`) has to do so itself.
  const script = /(?:"%_prog%"|"%~dp0\\node\.exe"|\bnode) +"%(?:~dp0|dp0%)\\([^"%]+)" +%\*/i.exec(text)?.[1];
  if (!script || /^@SET /im.test(text)) return as;
  const dir = path.dirname(file);
  const at = path.join(dir, ...script.split("\\"));
  if (!isFile(at)) return as;
  const node = path.join(dir, "node.exe");
  return [isFile(node) ? node : programFile("node", env), at, ...args];
}

/**
 * The program and arguments that start `file` on Windows. A `.cmd` or `.bat` runs only through cmd.exe, which reads the
 * line twice for one that hands its arguments on: every argument is quoted and its special characters escaped twice, as
 * cross-spawn does, so each reaches the program as it was.
 */
export function windowsLaunch(file: string, args: readonly string[], comspec: string): { file: string; args: string[]; verbatim: boolean } {
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args: [...args], verbatim: false };
  const meta = /([()\][%!^"`<>&|;, *?])/g;
  const quote = (a: string) => `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;
  const line = [file.replace(meta, "^$1").replaceAll("=", "^="), ...args.map((a) => quote(a).replace(meta, "^$1").replace(meta, "^$1"))].join(" ");
  return { file: comspec, args: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
}

/**
 * The environment a program gets. PowerShell 7 names its own modules in a variable that Windows PowerShell inherits and
 * can't load, not even for `Add-Type`. Without the variable it takes its own and the user's. One that was set for this
 * start, as an MCP server's settings can, stays.
 */
export function environmentFor(file: string, env: NodeJS.ProcessEnv, inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const modules = variable(env, "psmodulepath");
  if (modules === undefined || modules !== variable(inherited, "psmodulepath") || !/(^|[\\/])powershell(\.exe)?$/i.test(file)) return env;
  return Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== "psmodulepath"));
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
  if (!given?.shell) {
    const found = programFile(file, variable(env, "path") === undefined ? process.env : env);
    const others = rest.slice(given || rest[at] === undefined ? at + 1 : at);
    const its = environmentFor(found, env);
    if (its !== env) return [found, args, { ...given, env: its }, ...others];
    if (!/\.(cmd|bat)$/i.test(found)) return [found, ...rest];
    const [program, ...before] = withoutShim(found, args, env);
    const run = windowsLaunch(program, before, programFile("cmd.exe", process.env));
    return [run.file, run.args, { ...given, env: { ...env, ...NOT_FROM_HERE }, windowsVerbatimArguments: run.verbatim }, ...others];
  }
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
