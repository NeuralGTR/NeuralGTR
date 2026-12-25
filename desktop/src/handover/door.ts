/**
 * The way between the two apps: the Electron app listens for a few minutes after the user's yes, for one connection, and gives
 * it only to who has the word it left in a folder that is the user's alone. Any program of the user's can read that word, so it
 * keeps out other users of the computer, not another program: nothing secret goes through here
 * (docs/product/desktop-core.md#from-the-electron-app).
 *
 * The folder is in the home folder because every package of both apps reaches it there, also a Flatpak's.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { lstatSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";

import { ownFolder, readOwn, usersAlone } from "./access.js";
import { HANDOVER_VERSION, HandoverError, linesOf } from "./format.js";

/** Both apps' part of it is off without this (docs/product/desktop-core.md#from-the-electron-app). */
export const handoverOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.NEURALGTR_HANDOVER === "1";

export const OPEN_MS = 5 * 60_000;
const WORD_MS = 5_000;
/** The shortest limit of a socket's path on our systems, macOS's, with its end. */
const LONGEST_SOCKET = 103;

export const doorFolder = (home: string): string => path.join(home, ".neuralgtr", "handover");
const noteIn = (folder: string) => path.join(folder, "door.json");

interface Note {
  v: number;
  address: string;
  word: string;
}

const same = (a: string, b: string): boolean => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

const socketIn = (folder: string) => path.join(folder, "door");
function clean(folder: string): void {
  rmSync(noteIn(folder), { force: true });
  if (process.platform !== "win32") rmSync(socketIn(folder), { force: true });
}

/** Takes away what an app that crashed left. A door that may still be open is the other app's to close. */
export function sweepDoor(folder: string): void {
  const made = lstatSync(noteIn(folder), { throwIfNoEntry: false })?.mtimeMs;
  if (made !== undefined && Date.now() - made > OPEN_MS) clean(folder);
}

export interface Door {
  /** The one that had the word, and the lines it says after it. Fails with `expired` or `refused`. */
  opened: Promise<{ socket: net.Socket; lines: AsyncGenerator<string> }>;
  close(): void;
}

export async function openDoor(folder: string, openMs = OPEN_MS): Promise<Door> {
  ownFolder(folder);
  const address = process.platform === "win32" ? `\\\\.\\pipe\\neuralgtr-handover-${randomBytes(16).toString("hex")}` : socketIn(folder);
  if (process.platform !== "win32" && Buffer.byteLength(address) > LONGEST_SOCKET) throw new Error(`${address} is too long for a socket.`);
  clean(folder);
  const word = randomBytes(32).toString("hex");
  const server = net.createServer({ pauseOnConnect: true });
  let settle: { yes: (v: Awaited<Door["opened"]>) => void; no: (e: Error) => void };
  const opened = new Promise<Awaited<Door["opened"]>>((yes, no) => (settle = { yes, no }));
  opened.catch(() => undefined);
  let over = false;
  const finish = (how: () => void) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    server.close();
    clean(folder);
    how();
  };
  const timer = setTimeout(() => finish(() => settle.no(new HandoverError("expired"))), openMs);
  let asked = false;
  server.on("connection", (socket) => {
    socket.on("error", () => undefined);
    // One try: a wrong word closes the door, and the user has to ask again.
    if (asked || over) return void socket.destroy();
    asked = true;
    const slow = setTimeout(() => socket.destroy(), WORD_MS);
    const lines = linesOf(socket, 1024);
    void lines.next().then(
      (first) => {
        clearTimeout(slow);
        if (first.done || !same(first.value, word)) throw new HandoverError("refused");
        finish(() => settle.yes({ socket, lines }));
        // Closed meanwhile: nobody is there to use it.
      },
    ).catch(() => {
      clearTimeout(slow);
      socket.destroy();
      finish(() => settle.no(new HandoverError("refused")));
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(address, resolve);
    });
    writeFileSync(noteIn(folder), JSON.stringify({ v: HANDOVER_VERSION, address, word } satisfies Note), { mode: 0o600, flag: "wx" });
  } catch (e) {
    finish(() => settle.no(new HandoverError("other")));
    throw e;
  }
  return { opened, close: () => finish(() => settle.no(new HandoverError("cut"))) };
}

/** The way in, once the user said yes in the Electron app; null while there is none. */
function noteOf(folder: string): Note | null {
  try {
    if (!usersAlone(folder)) return null;
    const n = JSON.parse(readOwn(noteIn(folder))) as Partial<Note> | null;
    if (typeof n?.v !== "number" || typeof n.address !== "string" || typeof n.word !== "string") return null;
    // Never anything but the door this folder is for.
    const ours = process.platform === "win32" ? /^\\\\\.\\pipe\\neuralgtr-handover-[0-9a-f]{32}$/.test(n.address) : n.address === socketIn(folder);
    return ours ? (n as Note) : null;
  } catch {
    return null;
  }
}

/** Waits until the door is open and goes in. Fails with `expired`, or `cut` when stopped. */
export async function enter(folder: string, stop: AbortSignal, waitMs = OPEN_MS, lookMs = 500): Promise<net.Socket> {
  const until = Date.now() + waitMs;
  for (;;) {
    if (stop.aborted) throw new HandoverError("cut");
    const note = noteOf(folder);
    if (note && note.v !== HANDOVER_VERSION) throw new HandoverError("version");
    const socket = note ? await knock(note, stop) : null;
    if (socket) return socket;
    if (Date.now() >= until) throw new HandoverError("expired");
    await new Promise<void>((resolve) => {
      const go = () => {
        clearTimeout(timer);
        stop.removeEventListener("abort", go);
        resolve();
      };
      const timer = setTimeout(go, lookMs);
      stop.addEventListener("abort", go);
    });
  }
}

/** Null when nobody listens: what an app that crashed left behind. Windows keeps who knocks waiting while another one is in. */
const knock = (note: Note, stop: AbortSignal): Promise<net.Socket | null> =>
  new Promise((resolve) => {
    const socket = net.connect(note.address);
    const none = () => {
      stop.removeEventListener("abort", none);
      socket.destroy();
      resolve(null);
    };
    stop.addEventListener("abort", none);
    socket.once("error", none);
    socket.once("connect", () => {
      stop.removeEventListener("abort", none);
      socket.on("error", () => undefined);
      if (socket.destroyed) return;
      socket.write(`${note.word}\n`);
      resolve(socket);
    });
  });
