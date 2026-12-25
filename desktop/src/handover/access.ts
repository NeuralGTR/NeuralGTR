/** Folders and files of the handover that only this user can open, from the moment they are made. */

import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

/** Only a real folder of this user's that nobody else can open. On Windows `ownFolder` has seen to who can. */
export function usersAlone(folder: string): boolean {
  const is = lstatSync(folder);
  return is.isDirectory() && (process.platform === "win32" || (is.uid === process.getuid!() && (is.mode & 0o077) === 0));
}

/** Makes the folder, or takes the one that is there when it is the user's alone. */
export function ownFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!usersAlone(folder)) throw new Error(`${folder} isn't only yours.`);
  if (process.platform !== "win32") return;
  // By the user's id, as names are in the system's language. A new folder may have entries of its own, which only a reset takes away;
  // after it all are inherited, and then none is.
  const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const quiet: ExecFileSyncOptionsWithStringEncoding = { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] };
  const user = /S-1-[\d-]+/.exec(execFileSync(path.join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], quiet))?.[0];
  if (!user) throw new Error("The system doesn't say who the user is.");
  const icacls = path.join(system, "icacls.exe");
  execFileSync(icacls, [folder, "/reset"], quiet);
  execFileSync(icacls, [folder, "/inheritance:r", "/grant:r", `*${user}:(OI)(CI)F`], quiet);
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
