/**
 * What a model has read of the app's own instructions, kept on disk (docs/product/local-models.md#instructions-kept-on-disk):
 * reading them takes a 9B model half a minute, taking them back from a file about a second. The page marks the one
 * request whose text may be kept (`KEEP`), which holds nothing of the user's: their memories, projects, own
 * instructions and place are read after it. llama-server writes and reads the files itself (`--slot-save-path`).
 */

import { createHash } from "node:crypto";
import { readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import path from "node:path";

/** The field of a chat request that says its text may be kept. Taken out before the engine sees the request. */
export const KEEP = "keep_read";
/** Set on what another program asked for through the local API: none of its text is kept on disk. */
export const FROM_API = "x-neuralgtr-from-api";
/** The one slot it is read in, so what is saved is what was asked. */
export const SLOT = 0;
const UNUSED_DAYS = 30;

const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

/** The file's name: the model with how it runs, then what it read. Anything that differs is another file. */
export function keptName(engine: string, body: Record<string, unknown>): string {
  const { messages, tools, chat_template_kwargs: template } = body;
  return `${hash(engine)}-${hash(JSON.stringify([messages, tools, template]))}`;
}

const filesOf = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** The engine writes more than one file for a name, all of which start with it. */
export function dropKept(dir: string, name: string): void {
  for (const f of filesOf(dir)) if (f.startsWith(name)) rmSync(path.join(dir, f), { force: true });
}

/** Whether there is one to take back. It counts as used then. */
export function hasKept(dir: string, name: string): boolean {
  const mine = filesOf(dir).filter((f) => f.startsWith(name));
  const now = new Date();
  for (const f of mine) utimesSync(path.join(dir, f), now, now);
  return mine.includes(name);
}

/** One for each model: what it read before, with an older version of the app or other tools, goes. */
export function dropOthers(dir: string, name: string): void {
  const model = name.split("-")[0];
  for (const f of filesOf(dir)) if (f.startsWith(`${model}-`) && !f.startsWith(name)) rmSync(path.join(dir, f), { force: true });
}

/** When the app starts: those of models nobody used for a month, or that are gone. */
export function sweepKept(dir: string, now = Date.now()): void {
  for (const f of filesOf(dir)) {
    const file = path.join(dir, f);
    const s = statSync(file, { throwIfNoEntry: false });
    if (s && s.mtimeMs < now - UNUSED_DAYS * 86_400_000) rmSync(file, { force: true });
  }
}
