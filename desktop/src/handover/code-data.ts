/**
 * NeuralGTR Code's files in the Electron app's folder, read for the native one (files-data.ts). Both apps may go on side by side, so nothing may run twice: a session has no turn to continue, automations are off.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Automation } from "@/lib/agent/automations";
import { goalActive } from "@/lib/agent/goal";
import { replayLog } from "@/lib/agent/node/session-log";
import type { CodeSession } from "@/lib/agent/protocol";

import type { StoredProject } from "../code/host.js";

import { worktreeAt } from "./worktree.js";

export const SESSIONS = "code-sessions";
export const AUTOMATIONS = "code-automations.json";
export const SNAPSHOTS = "snapshots";
export const SNAPSHOT = /^[0-9a-f]{24}\.git$/;
export const SESSION_ID = /^[\w-]{1,64}$/;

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

type Fields = Record<string, unknown>;
const pick = <T>(v: Fields, names: readonly (keyof T & string)[]): Fields => Object.fromEntries(names.filter((n) => v[n] !== undefined).map((n) => [n, v[n]]));

/**
 * What a session brings: what was said and where it works. Not what the user allowed in it, nor what goes into its instructions,
 * which the host puts together anew. `automation`, `local`, `mcpSkills` and `cloud` only hold a session back, so they stay.
 */
const OF_SESSION = ["id", "projectId", "title", "createdAt", "updatedAt", "items", "todos", "model", "variant", "agent", "workProjectId", "branch", "lead", "automation", "local", "mcpSkills", "cloud", "unread", "archived"] as const satisfies readonly (keyof CodeSession)[];
export function sessionHere(v: CodeSession): Fields {
  // A goal that is still going would send messages by itself.
  const goal = v.goal && !goalActive(v.goal) ? { goal: v.goal } : {};
  return { ...pick<CodeSession>(v as unknown as Fields, OF_SESSION), ...goal, mode: "ask" };
}

const OF_PROJECT = ["id", "name", "root", "folders", "network", "sandbox", "addedAt", "scratch"] as const satisfies readonly (keyof StoredProject)[];
export const projectHere = (v: Fields): Fields => pick<StoredProject>(v, OF_PROJECT);

const isBranch = (v: unknown): v is string => typeof v === "string" && /^[^-\s]\S*$/.test(v);

/** A session's, subagent's or helper's worktree of `main`, a project here: with that one's permissions, as when it is made (code/host.ts). */
export function worktreeHere(v: Fields, main: StoredProject): Fields | null {
  const { id, root, addedAt, branch, baseBranch } = v;
  const lent = v.task === true || v.helper === true;
  // Only those are made from another worktree.
  if ((main.worktreeOf && !lent) || typeof root !== "string" || !path.isAbsolute(root) || !isBranch(branch) || !isBranch(baseBranch)) return null;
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

/** It runs in the project as it is here. `sandbox` lets its commands run with no one there to ask, so it needs both. */
export const automationHere = (a: Automation, project: StoredProject): Automation => ({ ...turnedOff(a), ctx: { ...a.ctx, project, sandbox: a.ctx.sandbox === true && project.sandbox === true } });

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
