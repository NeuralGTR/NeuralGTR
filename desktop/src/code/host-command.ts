/**
 * Where the agent's programs run. Inside the Flatpak (docs/product/desktop.md#flatpak) the app sees the Flatpak
 * runtime's /usr, not the computer's, so its commands, git, hooks, formatters, MCP servers and the terminal run on the
 * computer through `flatpak-spawn --host` (rules.ts `flatpakSpawnArgs`); everywhere else they run as they are.
 */

import { existsSync } from "node:fs";

import { flatpakSpawnArgs } from "./rules.js";

export const insideFlatpak = process.platform === "linux" && existsSync("/.flatpak-info");

/** A path on the computer, as this process can look at it (the Flatpak shows the computer's /usr under /run/host). */
export const hostPath = (p: string): string => (insideFlatpak ? `/run/host${p}` : p);

/** `cmd args`, to spawn in `cwd` with `env`, so that it runs on the computer itself. */
export function onHost(cmd: string, args: readonly string[], cwd: string, env: Record<string, string>): [string, string[], Record<string, string>] {
  if (!insideFlatpak) return [cmd, [...args], env];
  // flatpak-spawn itself only needs the session bus; the command gets exactly `env` (--clear-env).
  const own: Record<string, string> = {};
  for (const k of ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "PATH"]) if (process.env[k]) own[k] = process.env[k];
  return ["/usr/bin/flatpak-spawn", flatpakSpawnArgs(cmd, args, cwd, env), own];
}
