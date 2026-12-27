/**
 * Where the agent's programs run. Inside the Flatpak (docs/product/desktop.md#flatpak) the app sees the Flatpak
 * runtime's /usr, not the computer's, so its commands, git, hooks, formatters, MCP servers and the terminal run on the
 * computer through `flatpak-spawn --host` (rules.ts `flatpakSpawnArgs`); everywhere else they run as they are.
 */

import { existsSync } from "node:fs";
import path from "node:path";

import { flatpakSpawnArgs } from "./rules.js";

/**
 * On Windows a program started by its name is looked for in the folder it starts in before PATH, so a project could
 * bring its own `git.exe`. This variable turns that off: for what this process starts, and in the environment of git.
 */
export const NOT_FROM_HERE: Record<string, string> = process.platform === "win32" ? { NoDefaultCurrentDirectoryInExePath: "1" } : {};
Object.assign(process.env, NOT_FROM_HERE);

/** `core.hooksPath` for git without hooks: below a file, so no hook can ever be there (on Windows `/dev/null` is a folder one can make). */
export const NO_HOOKS = path.join(process.execPath, "none");

export const insideFlatpak = process.platform === "linux" && existsSync("/.flatpak-info");

/** A path on the computer, as this process can look at it (the Flatpak shows the computer's /usr under /run/host). */
export const hostPath = (p: string): string => (insideFlatpak ? `/run/host${p}` : p);

/**
 * `cmd args`, to spawn in `cwd` with `env`, so that it runs on the computer itself. `secrets` are more variables, for
 * values no other program may see: flatpak-spawn's arguments show in the process list, so there they go through file
 * descriptor 3 instead (the returned text, to write to it).
 */
export function onHost(cmd: string, args: readonly string[], cwd: string, env: Record<string, string>, secrets?: Record<string, string>): [string, string[], Record<string, string>, string?] {
  if (!insideFlatpak) return [cmd, [...args], { ...env, ...secrets }];
  // flatpak-spawn itself only needs the session bus; the command gets exactly `env` (--clear-env).
  const own: Record<string, string> = {};
  for (const k of ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "PATH"]) if (process.env[k]) own[k] = process.env[k];
  return ["/usr/bin/flatpak-spawn", flatpakSpawnArgs(cmd, args, cwd, env, !!secrets), own, secrets && Object.entries(secrets).map(([k, v]) => `${k}=${v}\0`).join("")];
}
