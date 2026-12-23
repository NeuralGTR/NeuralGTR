/**
 * Carrying an Electron install over (docs/product/desktop-core.md#from-the-electron-app): the native app's first start offers to
 * copy what NeuralGTR Code keeps as files. The Electron app's folder is only ever read, also while that app runs, and nothing
 * here is replaced. What sealed files hold and what the window stored aren't files we can read, so they aren't in it.
 *
 * Both apps may go on side by side, so nothing may run twice: a copied session has no turn to continue, and automations come
 * turned off. What the user allowed (approvals, trusted hooks, paired browsers) isn't copied: the app asks again.
 */

import { constants, existsSync, writeFileSync } from "node:fs";
import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Automation } from "@/lib/agent/automations";
import { replayLog } from "@/lib/agent/node/session-log";
import type { CodeSession } from "@/lib/agent/protocol";

import { appLocale } from "../app-locale.js";
import { CODE_PROJECTS_FILE } from "../code/rules.js";
import { translator } from "../i18n.js";

import { dialog } from "./electron.js";

const say = translator("desktop.dialogs", appLocale);

const SESSIONS = "code-sessions";
const AUTOMATIONS = "code-automations.json";
const SNAPSHOTS = "snapshots";
/** The user's answer, or what was copied. While it is missing the app may ask. */
const ANSWERED = "carried-over.json";

export interface Carried {
  projects: number;
  sessions: number;
  automations: number;
  /** What couldn't be read, by its name in the Electron app's folder. */
  failed: string[];
}

/** Whether there is something to copy, and the user hasn't answered or begun here. */
export const canCarry = (from: string, to: string): boolean =>
  path.resolve(from) !== path.resolve(to) && existsSync(path.join(from, CODE_PROJECTS_FILE)) && ![ANSWERED, CODE_PROJECTS_FILE].some((f) => existsSync(path.join(to, f)));

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";

/** Whole or not at all, and never over what is there. */
async function write(file: string, value: unknown): Promise<void> {
  if (existsSync(file)) return;
  const half = `${file}.${process.pid}.tmp`;
  await writeFile(half, JSON.stringify(value), { mode: 0o600 });
  await rename(half, file);
}

export async function carry(from: string, to: string): Promise<Carried> {
  const done: Carried = { projects: 0, sessions: 0, automations: 0, failed: [] };
  const list = async <T extends { id: string }>(name: string): Promise<T[]> => {
    try {
      const all: unknown = JSON.parse(await readFile(path.join(from, name), "utf8"));
      if (!Array.isArray(all)) throw new Error("not a list");
      return all.filter((x: unknown): x is T => typeof (x as T | null)?.id === "string");
    } catch (e) {
      if (!missing(e)) done.failed.push(name);
      return [];
    }
  };
  const names = async (folder: string): Promise<string[]> => {
    try {
      return await readdir(path.join(from, folder));
    } catch (e) {
      if (!missing(e)) done.failed.push(folder);
      return [];
    }
  };

  // Without its projects a session belongs nowhere, so this one must be readable.
  const projects = await list(CODE_PROJECTS_FILE);
  if (done.failed.length) throw new Error(`${CODE_PROJECTS_FILE} can't be read.`);

  await mkdir(path.join(to, SESSIONS), { recursive: true });
  // A session kept as a log is the log's, also when its older file is still there.
  const files = (await names(SESSIONS)).filter((n) => /^[\w-]{1,64}\.(json|log)$/.test(n)).sort((a, b) => Number(b.endsWith(".log")) - Number(a.endsWith(".log")));
  const seen = new Set<string>();
  for (const name of files) {
    const id = path.parse(name).name;
    if (seen.has(id)) continue;
    let session: CodeSession;
    try {
      const text = await readFile(path.join(from, SESSIONS, name), "utf8");
      const s = name.endsWith(".log") ? replayLog(text) : (JSON.parse(text) as CodeSession | null);
      if (s?.id !== id || !Array.isArray(s.items)) throw new Error("not a session");
      // The Electron app may still be in this turn, or continues it itself after a crash.
      session = { ...s, claim: undefined, redo: undefined };
    } catch {
      done.failed.push(`${SESSIONS}/${name}`);
      continue;
    }
    await write(path.join(to, SESSIONS, `${id}.json`), session);
    seen.add(id);
  }
  done.sessions = seen.size;

  // What a rewind goes back to: git folders of the app's own.
  for (const name of (await names(SNAPSHOTS)).filter((n) => /^[0-9a-f]{24}\.git$/.test(n))) {
    const [old, made] = [path.join(from, SNAPSHOTS, name), path.join(to, SNAPSHOTS, name)];
    if (existsSync(made)) continue;
    const half = `${made}.tmp`;
    try {
      if (!(await lstat(old)).isDirectory()) continue;
      await rm(half, { recursive: true, force: true });
      // A copy that shares the disk's blocks where it can; a lock is of a git that runs now.
      await cp(old, half, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (f) => !f.endsWith(".lock") });
      await rename(half, made);
    } catch (e) {
      await rm(half, { recursive: true, force: true }).catch(() => undefined);
      if ((e as NodeJS.ErrnoException).code === "ENOSPC") throw e;
      done.failed.push(`${SNAPSHOTS}/${name}`);
    }
  }

  const automations = await list<Automation>(AUTOMATIONS);
  if (automations.length) await write(path.join(to, AUTOMATIONS), automations.map((a) => ({ ...a, enabled: false, nextAt: null })));
  done.automations = automations.length;

  // Last: with these the app has begun, and is never asked about again.
  if (projects.length) await write(path.join(to, CODE_PROJECTS_FILE), projects);
  done.projects = projects.length;
  return done;
}

/** Asks once, before anything reads the app's folder. Without an answer the next start asks again. */
export async function offerToCarry(from: string, to: string): Promise<void> {
  if (!canCarry(from, to)) return;
  const answered = (a: object) => writeFileSync(path.join(to, ANSWERED), JSON.stringify(a), { mode: 0o600 });
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: say("carryMessage"),
    detail: say("carryDetail"),
    buttons: [say("carryCopy"), say("carryNot")],
    defaultId: 0,
  });
  if (response === 1) return answered({ copied: false });
  if (response !== 0) return;
  let done: Carried;
  try {
    done = await carry(from, to);
    answered({ copied: true, ...done });
  } catch (e) {
    console.error("The other app's data wasn't copied:", e);
    await dialog.showMessageBox({ type: "error", message: say("carryFailed"), detail: say("carryFailedDetail"), buttons: [say("carryOk")] });
    return;
  }
  if (!done.failed.length) return;
  console.warn(`Couldn't be read, and so not copied: ${done.failed.join(", ")}`);
  await dialog.showMessageBox({ type: "warning", message: say("carrySome", { count: done.failed.length }), detail: say("carrySomeDetail"), buttons: [say("carryOk")] });
}
