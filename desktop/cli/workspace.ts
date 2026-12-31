/**
 * The NeuralGTR project linked to the folder `ngtr` works in (docs/product/web.md#projects): its instructions and
 * memories, as the desktop app's agent host keeps them for automations. A folder is linked in the desktop app, so
 * `ngtr` finds it through the app's own Code projects list on this computer, and works without the app running or
 * the network.
 */

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { readWorkspaces, WORKSPACES_FILE, type WorkspaceContext } from "@/lib/chat/projects";

import { CODE_PROJECTS_FILE } from "../src/code/rules.js";

/** The desktop app's data folder: today's, else what 0.7.0 called it, else the Electron app's (docs/product/desktop-core.md#its-name). */
export function desktopDataDir(): string {
  let all = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
  if (process.platform === "darwin") all = path.join(os.homedir(), "Library", "Application Support");
  if (process.platform === "win32") all = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
  const [own, ...before] = ["NeuralGTR Desktop", "NeuralGTR Native", "NeuralGTR"].map((name) => path.join(all, name));
  return [own, ...before].find((dir) => existsSync(dir)) ?? own;
}

/** The context of the project linked to `root` in the desktop app's data folder `dir`, if there is one. */
export function desktopWorkspace(dir: string, root: string): WorkspaceContext | undefined {
  try {
    const list = JSON.parse(readFileSync(path.join(dir, CODE_PROJECTS_FILE), "utf8")) as unknown;
    if (!Array.isArray(list)) return undefined;
    const here = path.resolve(root);
    // The folder itself, never one of the app's worktrees of it (those are linked through the folder).
    const project = (list as Record<string, unknown>[]).find(
      (p) => p && typeof p.id === "string" && typeof p.root === "string" && path.resolve(p.root) === here && !p.worktreeOf && !p.task && !p.helper,
    );
    if (!project) return undefined;
    return readWorkspaces(JSON.parse(readFileSync(path.join(dir, WORKSPACES_FILE), "utf8")))[project.id as string];
  } catch {
    return undefined;
  }
}
