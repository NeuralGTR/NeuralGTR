/**
 * Opening a Code project, or a file in it, in the user's own editor (docs/product/code.md#opening-in-your-editor).
 * The main process finds the editors installed here (an app bundle on macOS, the editor's command on PATH elsewhere)
 * and starts the chosen one on a path it resolved inside the project itself; the page names only the editor's id.
 */

import { existsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { execFile, spawn } from "../start.js";

export interface Editor {
  id: string;
  name: string;
  /** macOS app bundle names, the first found wins. */
  apps: string[];
  /** The command it puts on PATH (Windows and Linux). */
  command: string;
  /** Takes `--goto file:line` (the VS Code family). */
  goto?: boolean;
}

/** Most used first: the project menu lists the ones found, in this order. */
export const EDITORS: readonly Editor[] = [
  { id: "vscode", name: "VS Code", apps: ["Visual Studio Code"], command: "code", goto: true },
  { id: "cursor", name: "Cursor", apps: ["Cursor"], command: "cursor", goto: true },
  { id: "windsurf", name: "Windsurf", apps: ["Windsurf"], command: "windsurf", goto: true },
  { id: "zed", name: "Zed", apps: ["Zed"], command: "zed" },
  { id: "vscodium", name: "VSCodium", apps: ["VSCodium"], command: "codium", goto: true },
  { id: "idea", name: "IntelliJ IDEA", apps: ["IntelliJ IDEA", "IntelliJ IDEA Ultimate", "IntelliJ IDEA CE"], command: "idea" },
  { id: "webstorm", name: "WebStorm", apps: ["WebStorm"], command: "webstorm" },
  { id: "pycharm", name: "PyCharm", apps: ["PyCharm", "PyCharm Professional Edition", "PyCharm CE"], command: "pycharm" },
  { id: "sublime", name: "Sublime Text", apps: ["Sublime Text"], command: "subl" },
  { id: "xcode", name: "Xcode", apps: ["Xcode"], command: "" },
];

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** The executable for `command` on PATH, or null (PATHEXT's endings on Windows). */
export function onPath(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  if (!command) return null;
  const dirs = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d));
  const ends = platform === "win32" ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  for (const d of dirs) for (const e of ends) if (isFile(path.join(d, command + e))) return path.join(d, command + e);
  return null;
}

/** Where an editor is on this computer: its app bundle (macOS) or its command, or null. */
export function findEditor(e: Editor, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string | null {
  if (platform === "darwin") {
    for (const name of e.apps)
      for (const dir of ["/Applications", path.join(os.homedir(), "Applications"), "/Applications/Setapp"]) {
        const app = path.join(dir, `${name}.app`);
        if (existsSync(app)) return app;
      }
    return null;
  }
  return onPath(e.command, env, platform);
}

/** The editors found here, in EDITORS's order. */
export const installedEditors = () => EDITORS.flatMap((e) => (findEditor(e) ? [{ id: e.id, name: e.name }] : []));

/**
 * The program and arguments that open `target` (a folder, or a file with an optional line) in the editor found at
 * `at`. A Windows command is a `.cmd` most of the time, which only runs through cmd.exe: the path is quoted whole, and
 * Windows paths can't hold a quote.
 */
export function editorLaunch(e: Editor, at: string, target: string, line: number | null, platform: NodeJS.Platform): { file: string; args: string[]; verbatim?: boolean } {
  const where = line && e.goto ? ["--goto", `${target}:${line}`] : [target];
  // `open -a` hands the path to the app whether or not it is running (arguments after --args reach only a new launch),
  // so on macOS the file opens without its line.
  if (platform === "darwin") return { file: "open", args: ["-a", at, target] };
  if (platform === "win32" && /\.(cmd|bat)$/i.test(at)) return { file: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", `"${[at, ...where].map((a) => `"${a}"`).join(" ")}"`], verbatim: true };
  return { file: at, args: where };
}

/** Starts the editor, detached; resolves once it started (or with the error to show). */
export function openInEditor(id: string, target: string, line: number | null): Promise<void> {
  const e = EDITORS.find((x) => x.id === id);
  const at = e ? findEditor(e) : null;
  if (!e || !at) return Promise.reject(new Error("That editor isn't installed on this computer."));
  const { file, args, verbatim } = editorLaunch(e, at, target, line, process.platform);
  if (process.platform === "darwin")
    return new Promise((resolve, reject) => execFile(file, args, (err) => (err ? reject(new Error(`Couldn't open ${e.name}.`)) : resolve())));
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: verbatim });
    child.once("error", () => reject(new Error(`Couldn't open ${e.name}.`)));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
