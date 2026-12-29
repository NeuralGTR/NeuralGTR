/** Folders and files of the handover that only this user can open, from the moment they are made. */

import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { execFile } from "../start.js";

/** Only a real folder of this user's that nobody else can open. On Windows `ownFolder` has seen to who can. */
export function usersAlone(folder: string): boolean {
  const is = lstatSync(folder);
  return is.isDirectory() && (process.platform === "win32" || (is.uid === process.getuid!() && (is.mode & 0o077) === 0));
}

/** Makes the folder, or takes the one that is there when it is the user's alone. */
export async function ownFolder(folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!usersAlone(folder)) throw new Error(`${folder} isn't only yours.`);
  if (process.platform !== "win32") return;
  // By the user's id, as names are in the system's language. A new folder may have entries of its own, which only a reset takes away;
  // after it all are inherited, and then none is.
  const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const start = promisify(execFile);
  const quiet = { windowsHide: true };
  const user = /S-1-[\d-]+/.exec((await start(path.join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], quiet)).stdout)?.[0];
  if (!user) throw new Error("The system doesn't say who the user is.");
  const icacls = path.join(system, "icacls.exe");
  await start(icacls, [folder, "/reset"], quiet);
  await start(icacls, [folder, "/inheritance:r", "/grant:r", `*${user}:(OI)(CI)F`], quiet);
}

/** A file of ours, never what a link leads to. */
export function readOwn(file: string): string {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
