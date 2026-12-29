/**
 * What has come over so far, in a folder of its own in the native app's data. Nothing uses it until all of it is there and
 * counted, and the list is written last: a folder without one is what an interruption left, and is deleted.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import path from "node:path";

import { ownFolder, usersAlone } from "./access.js";
import { HANDOVER_VERSION, HandoverError, MAX_ITEM_BYTES, PART_BYTES, readLine, seal, type Again, type Kind, type Missed } from "./format.js";

const MAX_ITEMS = 1_000_000;
const MAX_NAMED = 10_000;

export interface Staged {
  items: { kind: Kind; id: string; file: string }[];
  missed: (Missed & { id: string })[];
  again: Again[];
  /** Which copy in a file it is from. */
  copy?: string;
  /** The other app's local models come with it (models.ts). */
  models?: boolean;
}
export interface Progress {
  kind: Kind | null;
  items: number;
  /** 0 while it isn't known. */
  of: number;
  bytes: number;
}

const folderIn = (data: string) => path.join(data, "handover");
const listIn = (data: string) => path.join(folderIn(data), "list.json");

/** Something came, whole or not. */
export const isBegun = (data: string): boolean => existsSync(folderIn(data));
export const dropStaged = (data: string): void => rmSync(folderIn(data), { recursive: true, force: true });

/** What waits to be added; null when nothing does. Deletes what an interruption left. */
export function staged(data: string): Staged | null {
  if (!existsSync(folderIn(data))) return null;
  try {
    if (!usersAlone(folderIn(data))) throw new Error("not ours");
    return JSON.parse(readFileSync(listIn(data), "utf8")) as Staged;
  } catch {
    dropStaged(data);
    return null;
  }
}

export const stagedBytes = (data: string, file: string): Buffer => readFileSync(path.join(folderIn(data), file));
export const stagedPath = (data: string, file: string): string => path.join(folderIn(data), file);

const isFull = (e: unknown) => ["ENOSPC", "EDQUOT"].includes((e as NodeJS.ErrnoException).code ?? "");

/** Keeps all that `lines` say. Whatever goes wrong, nothing of it is left. */
export async function stage(data: string, lines: AsyncIterable<string>, tell: (p: Progress) => void, more: Pick<Staged, "copy" | "models"> = {}): Promise<void> {
  dropStaged(data);
  mkdirSync(data, { recursive: true });
  await ownFolder(folderIn(data));
  let writing: { kind: Kind; id: string; file: string; size: number; to: FileHandle } | null = null;
  try {
    const all: Staged = { items: [], missed: [], again: [], ...more };
    const ids = new Set<string>();
    const sealed = seal();
    let of = 0;
    let bytes = 0;
    let at = 0;
    let ended = false;
    for await (const line of lines) {
      const l = readLine(line);
      if (at++ === 0) {
        if (l.t !== "hello") throw new HandoverError("changed");
        if (l.v !== HANDOVER_VERSION) throw new HandoverError("version");
      } else if (l.t === "hello") throw new HandoverError("changed");
      if (l.t === "end") {
        const mine = sealed.end();
        if (writing || l.items !== mine.items || l.sha256 !== mine.sha256) throw new HandoverError("changed");
        ended = true;
        break;
      }
      sealed.add(line, l.t === "part" && l.last);
      if (l.t === "plan") of = l.items;
      else if (l.t === "again") {
        if (all.again.length >= MAX_NAMED) throw new HandoverError("changed");
        all.again.push({ what: l.what, name: l.name });
      } else if (l.t === "missed") {
        if (writing && writing.kind === l.kind && writing.id === l.id) {
          await writing.to.close();
          rmSync(stagedPath(data, writing.file));
          writing = null;
        } else if (writing) throw new HandoverError("changed");
        if (all.missed.length >= MAX_NAMED) throw new HandoverError("changed");
        all.missed.push({ kind: l.kind, id: l.id, name: l.name, why: l.why });
      } else if (l.t === "part") {
        if (!writing) {
          if (ids.has(`${l.kind}/${l.id}`) || all.items.length >= MAX_ITEMS) throw new HandoverError("changed");
          ids.add(`${l.kind}/${l.id}`);
          // Named by us: an id never becomes a path here.
          const file = String(all.items.length);
          writing = { kind: l.kind, id: l.id, file, size: 0, to: await open(stagedPath(data, file), "wx", 0o600) };
        } else if (writing.kind !== l.kind || writing.id !== l.id) throw new HandoverError("changed");
        const part = Buffer.from(l.data, "base64");
        writing.size += part.length;
        bytes += part.length;
        if (part.length > PART_BYTES || writing.size > MAX_ITEM_BYTES) throw new HandoverError("changed");
        await writing.to.writeFile(part);
        if (l.last) {
          await writing.to.close();
          all.items.push({ kind: writing.kind, id: writing.id, file: writing.file });
          writing = null;
        }
        tell({ kind: l.kind, items: all.items.length, of: of && Math.max(of, all.items.length), bytes });
      }
    }
    if (!ended) throw new HandoverError("cut");
    writeFileSync(`${listIn(data)}.tmp`, JSON.stringify(all), { mode: 0o600, flag: "wx", flush: true });
    renameSync(`${listIn(data)}.tmp`, listIn(data));
  } catch (e) {
    await writing?.to.close().catch(() => undefined);
    dropStaged(data);
    if (e instanceof HandoverError) throw e;
    throw new HandoverError(isFull(e) ? "full" : "cut");
  }
}
