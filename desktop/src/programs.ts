/** The programs that ship with the app, and what macOS knows it by. */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { app } from "./app-host/system.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** A program shipped in the app's resources, or built into build/bin/ while developing. */
export const program = (name: string): string =>
  path.join(...(app.isPackaged ? [process.resourcesPath] : [here, "..", "build"]), "bin", process.platform === "win32" ? `${name}.exe` : name);

/** The id in a bundle's Contents folder, as macOS keeps permissions for it; none outside a .app bundle. */
export function bundleIdIn(contents: string): string | undefined {
  try {
    return /<key>CFBundleIdentifier<\/key>\s*<string>([\w.-]+)<\/string>/.exec(readFileSync(path.join(contents, "Info.plist"), "utf8"))?.[1];
  } catch {
    return undefined;
  }
}

/**
 * What `ngtr-input` gets of the environment: nothing, but on Linux where the screen and the desktop's portal are, which
 * only the environment says.
 */
export function inputEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (process.platform !== "linux") return {};
  const names = ["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_SESSION_TYPE", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "HOME"];
  return Object.fromEntries(names.flatMap((n) => (env[n] ? [[n, env[n]]] : [])));
}
