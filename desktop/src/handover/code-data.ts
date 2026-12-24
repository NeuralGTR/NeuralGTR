/**
 * NeuralGTR Code's files in the Electron app's folder, read for another app (app-host/carry.ts copies them, source.ts hands
 * them over). Both apps may go on side by side, so nothing may run twice: a session has no turn to continue, automations are off.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Automation } from "@/lib/agent/automations";
import { replayLog } from "@/lib/agent/node/session-log";
import type { CodeSession } from "@/lib/agent/protocol";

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

export const turnedOff = (a: Automation): Automation => ({ ...a, enabled: false, nextAt: null });
