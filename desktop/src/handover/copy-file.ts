/**
 * On macOS the Electron app writes its copy into a file, which waits in its own data folder for the native one
 * (docs/product/desktop-core.md#the-copy-on-a-mac): both apps have one name there, so one may have taken the other's place
 * before the copy is wanted. The file says what the door would, and has no more secrets in it than that: none.
 *
 * It is the user's alone, has its name only once it is whole, isn't backed up, and is deleted when it was added, when the user
 * says so, or by whichever of the two apps runs once it is a week old.
 */

import { closeSync, constants, createReadStream, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readSync, readdirSync, renameSync, rmSync, rmdirSync, statfsSync, writeSync, type Stats } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { execFile } from "../start.js";

import { ownFolder, usersAlone } from "./access.js";
import { SESSIONS, SNAPSHOTS } from "./code-data.js";
import { HandoverError, linesFrom, linesOf, readLine, type Source } from "./format.js";

export const KEEP_MS = 7 * 24 * 60 * 60_000;
/** Whether the copy goes through a file on this system. */
export const byFile = (): boolean => process.platform === "darwin";

/** In the Electron app's data folder, which no command of the agent may read (PRIVATE_HOME_PATHS in code/rules.ts). */
export const copyFolder = (electronData: string): string => path.join(electronData, "handover-copy");
const WHOLE = "copy";
const PART = "copy.part";

export interface Copy {
  /** This copy and no later one. */
  id: string;
  at: number;
  /** Null when the copy doesn't say. */
  chats: number | null;
}

const idOf = (is: Stats): string => `${is.ino}-${is.mtimeMs}-${is.size}`;
/** A clock that was set back mustn't keep it for longer. */
const isOver = (is: Stats): boolean => Math.abs(Date.now() - is.mtimeMs) >= KEEP_MS;

/** The copy, opened: never what a link leads to, nor a file that anyone else has or may open. */
function openWhole(electronData: string): { fd: number; is: Stats } | null {
  const folder = copyFolder(electronData);
  let fd: number;
  try {
    if (!usersAlone(folder)) return null;
    fd = openSync(path.join(folder, WHOLE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  const is = fstatSync(fd);
  if (is.isFile() && is.uid === process.getuid!() && (is.mode & 0o077) === 0 && is.nlink === 1) return { fd, is };
  closeSync(fd);
  return null;
}

/** The copy that waits, if there is one. */
export function waitingCopy(electronData: string): Copy | null {
  const it = openWhole(electronData);
  if (!it) return null;
  try {
    if (isOver(it.is)) return null;
    // Its first two lines are short, and the second is the plan.
    const start = Buffer.alloc(1024);
    const plan = start.toString("utf8", 0, readSync(it.fd, start, 0, start.length, 0)).split("\n")[1];
    let chats: number | null = null;
    try {
      const l = readLine(plan ?? "");
      if (l.t === "plan") chats = l.chats ?? null;
    } catch {
      // Whether it is a copy at all is found out when it is read.
    }
    return { id: idOf(it.is), at: it.is.mtimeMs, chats };
  } finally {
    closeSync(it.fd);
  }
}

/** The lines of the copy, and which one they are of. Fails when there is none. */
export function readCopy(electronData: string): { id: string; lines: AsyncGenerator<string> } {
  const it = openWhole(electronData);
  if (!it) throw new HandoverError("changed");
  return { id: idOf(it.is), lines: linesOf(createReadStream("", { fd: it.fd, start: 0, highWaterMark: 256 * 1024 }) as AsyncIterable<Buffer>) };
}

/** Deletes the copy; with `id` only when it is that one. Nothing outside its own folder is ever touched. */
export function deleteCopy(electronData: string, id?: string): void {
  const folder = copyFolder(electronData);
  if (id !== undefined && waitingCopy(electronData)?.id !== id) return;
  if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) return;
  rmSync(path.join(folder, WHOLE), { force: true });
  tidy(folder);
}

/** What is older than a week goes, whole or half. With `halves` every half one does: only the Electron app knows that it writes none. */
export function sweepCopies(electronData: string, halves = false): void {
  const folder = copyFolder(electronData);
  try {
    if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) return;
    for (const name of [WHOLE, PART]) {
      const is = lstatSync(path.join(folder, name), { throwIfNoEntry: false });
      if (is && (isOver(is) || (halves && name === PART))) rmSync(path.join(folder, name), { force: true });
    }
    tidy(folder);
  } catch (e) {
    console.error("The copy for the other app couldn't be tidied:", e);
  }
}

function tidy(folder: string): void {
  if (!readdirSync(folder).length) rmdirSync(folder);
}

/** What the copy is made of. Its bytes are written as text, which takes a third more. */
const PARTS = ["IndexedDB", "Local Storage", SESSIONS, SNAPSHOTS];
const SPARE = 512 * 1024 * 1024;

function sizeOf(at: string): number {
  const is = lstatSync(at, { throwIfNoEntry: false });
  if (!is) return 0;
  if (!is.isDirectory()) return is.isFile() ? is.size : 0;
  return readdirSync(at).reduce((sum, name) => sum + sizeOf(path.join(at, name)), 0);
}

/** Whether the disk has room for a copy, as far as can be told before it is written. */
export function hasRoom(electronData: string): boolean {
  try {
    const { bavail, bsize } = statfsSync(electronData);
    const old = lstatSync(path.join(copyFolder(electronData), WHOLE), { throwIfNoEntry: false })?.size ?? 0;
    return bavail * bsize + old >= PARTS.reduce((sum, p) => sum + sizeOf(path.join(electronData, p)), 0) * 1.4 + SPARE;
  } catch {
    // Files come and go while the app runs. A disk that fills up is noticed while writing too.
    return true;
  }
}

/** Writes all that `source` has. Whatever goes wrong, nothing of it is left. One at a time: the half copy has one name. */
export async function writeCopy(electronData: string, source: Source, stop: AbortSignal, tell: (items: number) => void): Promise<Copy> {
  const folder = copyFolder(electronData);
  const [whole, part] = [path.join(folder, WHOLE), path.join(folder, PART)];
  await ownFolder(folder);
  let fd: number | null = null;
  try {
    // Before there is anything in it. If the system won't, there is no copy. It can take ten seconds and more.
    await promisify(execFile)("/usr/bin/tmutil", ["addexclusion", folder], { timeout: 60_000, signal: stop });
    rmSync(part, { force: true });
    fd = openSync(part, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    let items = 0;
    for await (const line of linesFrom(source)) {
      if (stop.aborted) throw new HandoverError("cut");
      const bytes = Buffer.from(`${line}\n`);
      for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
      if (line.startsWith('{"t":"part"') && line.includes('"last":true')) tell(++items);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    if (stop.aborted) throw new HandoverError("cut");
    renameSync(part, whole);
    const made = waitingCopy(electronData);
    if (!made) throw new Error("The copy can't be read back.");
    return made;
  } catch (e) {
    if (fd !== null) closeSync(fd);
    rmSync(part, { force: true });
    if (existsSync(folder)) tidy(folder);
    if (stop.aborted) throw new HandoverError("cut");
    if (["ENOSPC", "EDQUOT"].includes((e as NodeJS.ErrnoException).code ?? "")) throw new HandoverError("full");
    throw e;
  }
}
