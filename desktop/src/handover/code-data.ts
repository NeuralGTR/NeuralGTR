/**
 * NeuralGTR Code's files in the Electron app's folder, read for the native one (files-data.ts). Both apps may go on side by side, so nothing may run twice: a session has no turn to continue, automations are off.
 */

import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { checkInput, type Automation, type AutomationRun } from "@/lib/agent/automations";
import { goalActive } from "@/lib/agent/goal";
import { replayLog } from "@/lib/agent/node/session-log";
import type { CodeSession, RunContext } from "@/lib/agent/protocol";

import type { StoredProject } from "../code/host.js";
import { addFolders, isInside, projectFolderAllowed } from "../code/rules.js";

import { counts, fields, isFields, items, list, maybe, number, shallow, text, when, yesNo, type Fields, type Shape } from "./shapes.js";
import { worktreeAt } from "./worktree.js";

export const SESSIONS = "code-sessions";
export const AUTOMATIONS = "code-automations.json";
export const SNAPSHOTS = "snapshots";
export const SNAPSHOT = /^[0-9a-f]{24}\.git$/;
/** The ids the app makes. Any other could name a place, or pass for something else where ids are part of a name (code/trust.ts). */
export const ID = /^(?!__proto__$)[\w-]{1,64}$/;

/** The files with a session each. One kept as a log is the log's, also when its older file is still there. */
export function sessionFiles(names: string[]): { id: string; name: string }[] {
  const all = new Map<string, string>();
  for (const name of names.filter((n) => /^[\w-]{1,64}\.(json|log)$/.test(n))) {
    const id = path.parse(name).name;
    if (!all.has(id) || name.endsWith(".log")) all.set(id, name);
  }
  return [...all].map(([id, name]) => ({ id, name }));
}

/** Without the claim: the Electron app may still be in this turn, or continues it itself after a crash. */
export async function readSession(file: string): Promise<CodeSession> {
  const text = await readFile(file, "utf8");
  const s = file.endsWith(".log") ? replayLog(text) : (JSON.parse(text) as CodeSession | null);
  if (s?.id !== path.parse(file).name || !Array.isArray(s.items)) throw new Error("not a session");
  return { ...s, claim: undefined, redo: undefined };
}

/** Its permission mode is chosen anew too, by who turns it on here. */
export const turnedOff = (a: Automation): Automation => ({ ...a, mode: "ask", enabled: false, nextAt: null });

const pick = (v: Fields, shape: Shape): Fields => Object.fromEntries(Object.keys(shape).filter((n) => v[n] !== undefined).map((n) => [n, v[n]]));

/**
 * What a session brings: what was said and where it works. Not what the user allowed in it, nor what goes into its instructions,
 * which the host puts together anew. `automation`, `local`, `mcpSkills` and `cloud` only hold a session back, so they stay.
 */
const OF_SESSION = {
  ...{ id: text, projectId: text, title: text, createdAt: when, updatedAt: when, items, todos: maybe(list(fields({ content: text, status: text }))) },
  ...{ model: maybe(text), variant: maybe(text), agent: maybe(text), workProjectId: maybe(text), branch: maybe(text), lead: maybe(text), automation: maybe(text) },
  ...{ local: maybe(yesNo), mcpSkills: maybe(list(text)), cloud: maybe(fields({ repo: text, commit: text })), unread: maybe(yesNo), archived: maybe(yesNo) },
} satisfies Shape<CodeSession>;
const isSession = fields({ ...OF_SESSION, goal: maybe(fields({ status: text, objective: text, round: counts, quiet: maybe(counts), reason: maybe(text) })) });

/** Null when a part of it isn't what the app writes: one such session would keep Code from starting, or the window from its host. */
export function sessionHere(v: Fields): Fields | null {
  if (!shallow(v) || !isSession(v)) return null;
  // A goal that is still going would send messages by itself.
  const { goal } = v as unknown as CodeSession;
  return { ...pick(v, OF_SESSION), ...(goal && !goalActive(goal) ? { goal } : {}), mode: "ask" };
}

const OF_PROJECT = { id: text, name: text, root: text, folders: maybe(list(text)), network: maybe(yesNo), sandbox: maybe(yesNo), addedAt: when, scratch: maybe(yesNo) } satisfies Shape<StoredProject>;
const isProject = fields(OF_PROJECT);

const real = (dir: string): string => {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
};
/** As when the user opens one. A copy can also spell the home folder in another way, or name one that holds it. */
const mayOpen = (dir: string, home: string): boolean =>
  // Windows signs the user in at the computer of such a path as soon as it is looked at.
  path.isAbsolute(dir) && !path.resolve(dir).startsWith("\\\\") && projectFolderAllowed(dir, home) && !isInside(real(dir), real(home));

/** Null when it isn't one that the user could have opened here. */
export function projectHere(v: Fields): Fields | null {
  if (!isProject(v)) return null;
  const { root, folders = [], ...rest } = pick(v, OF_PROJECT) as unknown as StoredProject;
  const home = os.homedir();
  if (![root, ...folders].every((dir) => mayOpen(dir, home))) return null;
  try {
    const more = addFolders(root, [], folders, home);
    return { ...rest, root: path.resolve(root), ...(more.length ? { folders: more } : {}) };
  } catch {
    return null;
  }
}

const isBranch = (v: unknown): v is string => typeof v === "string" && /^[^-\s]\S*$/.test(v);

/** A session's, subagent's or helper's worktree of `main`, a project here: with that one's permissions, as when it is made (code/host.ts). */
export function worktreeHere(v: Fields, main: StoredProject): Fields | null {
  const { id, root, addedAt, branch, baseBranch } = v;
  const lent = v.task === true || v.helper === true;
  // Only those are made from another worktree.
  if ((main.worktreeOf && !lent) || !when(addedAt) || typeof root !== "string" || !path.isAbsolute(root) || !isBranch(branch) || !isBranch(baseBranch)) return null;
  const at = worktreeAt(root, main.root);
  if (!at) return null;
  return {
    ...at,
    ...{ id, name: main.name, network: main.network, addedAt, worktreeOf: main.id, branch, baseBranch },
    ...(main.sandbox === true ? { sandbox: true } : {}),
    ...(main.folders?.length && !lent ? { folders: main.folders } : {}),
    ...(v.task === true ? { task: true } : {}),
    ...(v.helper === true ? { helper: true } : {}),
  };
}

const isRun = fields({ at: when, status: text, sessionId: maybe(text), branch: maybe(text), note: maybe(text) } satisfies Shape<AutomationRun>);
const isKept = fields({ createdAt: when, lastRun: (v) => v === null || isRun(v), history: maybe(list(isRun)), runs: fields({ day: text, count: counts }) } satisfies Shape<Automation>);
const isContext = fields({
  ...{ model: text, modelInfo: maybe(fields({ id: text })), describer: (v) => v === undefined || v === null || isFields(v), contextTokens: maybe(number), sandbox: maybe(yesNo) },
  ...{ platform: maybe(text), extra: maybe(isFields), media: maybe(list(text)), workspace: maybe(isFields) },
} satisfies Shape<RunContext>);

/** The id of the project it runs in. */
export const projectOf = (v: Fields): unknown => (isFields(v.ctx) && isFields(v.ctx.project) ? v.ctx.project.id : undefined);

/**
 * It runs in the project as it is here. `sandbox` lets its commands run with no one there to ask, so it needs both. Null when
 * a part of it isn't what the app writes: one such automation would stop all of them.
 */
export function automationHere(v: Fields, project: StoredProject): Automation | null {
  if (!shallow(v) || !isKept(v) || !isContext(v.ctx)) return null;
  const { id, createdAt, lastRun, history, runs, ctx } = v as unknown as Automation;
  try {
    const input = checkInput({ ...v, ctx: { ...ctx, project, sandbox: ctx.sandbox === true && project.sandbox === true } });
    return turnedOff({ ...input, id, createdAt, lastRun, ...(history ? { history } : {}), runs, nextAt: null });
  } catch {
    return null;
  }
}

/** The files of a checkpoint store that hold checkpoints. Others can name a program for git to run, or another folder to read. Its `index` is made anew at the next checkpoint. */
export const ofStore = ([first, second]: string[]): boolean =>
  second === undefined ? ["HEAD", "packed-refs"].includes(first) : first === "refs" || first === "logs" || (first === "objects" && /^([0-9a-f]{2}|pack)$/.test(second));

/** A store's settings, written anew: of `theirs` only how the disk works. Null for a store of a kind these files don't make up alone. */
export function storeConfig(theirs: string): string | null {
  const lines = theirs.split(/\r?\n/);
  if (lines.some((l) => /^\s*repositoryformatversion\b/i.test(l) && !/^\s*repositoryformatversion\s*=\s*0\s*$/i.test(l))) return null;
  const disk = lines.flatMap((l) => /^\s*((?:filemode|ignorecase|precomposeunicode|symlinks)\s*=\s*(?:true|false))\s*$/i.exec(l)?.[1] ?? []);
  return ["[core]", "repositoryformatversion = 0", "bare = false", ...disk].join("\n\t") + "\n";
}
