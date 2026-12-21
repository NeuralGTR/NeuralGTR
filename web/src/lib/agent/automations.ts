/**
 * Code automations (docs/product/code.md#automations): a prompt, a command the user approved, or both (the command,
 * then the prompt with its output), that the agent host runs in a project on a schedule, with no one at the machine. This module is the pure part: the schedule, when the next run is, the caps,
 * and checking what a client sends. The host (host.ts) keeps the list, runs them and saves them.
 *
 * Runs use the user's own model connection, which may cost money per token, so every automation has a floor on how
 * often it runs and a cap on runs per day, and the host has a cap across all of them (AGENTS.md: a cost note and a
 * cap for every paid service).
 */

import type { RunContext } from "./protocol";
import type { Mode } from "./tools";
import { formatter, translator } from "@/lib/i18n/core";

export type Schedule =
  /** Every so many minutes (at least MIN_INTERVAL_MINUTES). */
  | { kind: "every"; minutes: number }
  /** At a local time ("HH:MM") on the given weekdays (0 = Sunday); every day when `days` is empty. */
  | { kind: "daily"; time: string; days: number[] };

export interface AutomationRun {
  at: number;
  status: "started" | "done" | "failed" | "skipped";
  /** The session the run made (not for a skipped one). */
  sessionId?: string;
  /** A run in its own worktree: the branch its work was committed on (none when it changed nothing). */
  branch?: string;
  /** Why it was skipped or failed, in plain words. */
  note?: string;
}

export interface Automation {
  id: string;
  name: string;
  /** What the agent does; empty when the automation only runs its command (then no model is used). */
  prompt: string;
  /** A command that runs first, exactly as the user approved it when saving (desktop/src/code/automation-command.ts). */
  command?: string;
  /** Where it runs and with which model: taken from the window when the automation was saved. */
  ctx: RunContext;
  mode: Exclude<Mode, "plan">;
  schedule: Schedule;
  enabled: boolean;
  /**
   * Each run works in a git worktree of its own (docs/product/code.md#automations-in-a-worktree): the project folder
   * isn't touched, the work ends as a commit on its own branch, and the run's session is archived when it ends.
   */
  worktree?: boolean;
  createdAt: number;
  /** When it runs next; null while it is turned off. */
  nextAt: number | null;
  lastRun: AutomationRun | null;
  /** Runs started on `day` (local YYYY-MM-DD), for the daily cap. */
  runs: { day: string; count: number };
}

/** What a client sends to add or change one; the host fills in the rest. */
export type AutomationInput = Pick<Automation, "name" | "prompt" | "ctx" | "mode" | "schedule" | "enabled" | "worktree" | "command"> & { id?: string };

export const MIN_INTERVAL_MINUTES = 15;
/** Runs one automation may start in a day. */
export const MAX_RUNS_PER_DAY = 24;
/** Runs all automations together may start in a day. */
export const MAX_HOST_RUNS_PER_DAY = 100;
/** How many automations one host keeps. */
export const MAX_AUTOMATIONS = 50;
/** Steps one run may take (Settings → Code's own limit may be lower; the smaller one applies). */
export const MAX_AUTOMATION_STEPS = 60;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Local calendar day of a time, as YYYY-MM-DD. */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The first run strictly after `after`. */
export function nextRun(s: Schedule, after: number): number {
  if (s.kind === "every") return after + Math.max(MIN_INTERVAL_MINUTES, s.minutes) * 60_000;
  const [h, m] = s.time.split(":").map(Number);
  const d = new Date(after);
  // Today's time first, then each following day, until a weekday that is on (at most a week ahead).
  for (let i = 0; i <= 7; i++) {
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m, 0, 0);
    if (at.getTime() > after && (!s.days.length || s.days.includes(at.getDay()))) return at.getTime();
  }
  // Unreachable with valid days; a day later rather than a tight loop.
  return after + 86_400_000;
}

/** Why an automation can't start a run at `now`, or null when it can. Pure: the host passes its own counts. */
export function blockedReason(a: Automation, now: number, hostRunsToday: number): string | null {
  const t = translator("code");
  const today = dayOf(now);
  if (a.runs.day === today && a.runs.count >= MAX_RUNS_PER_DAY) return t("automationRules.perAutomationCap", { count: MAX_RUNS_PER_DAY });
  if (hostRunsToday >= MAX_HOST_RUNS_PER_DAY) return t("automationRules.hostCap", { count: MAX_HOST_RUNS_PER_DAY });
  return null;
}

/** The automation's run count after a run started at `now`. */
export function counted(a: Automation, now: number): Automation["runs"] {
  const day = dayOf(now);
  return { day, count: a.runs.day === day ? a.runs.count + 1 : 1 };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Checks a schedule from a client; throws a plain message when it isn't one. */
export function checkSchedule(v: unknown): Schedule {
  const s = (v ?? {}) as Partial<Record<string, unknown>>;
  if (s.kind === "every") {
    const minutes = Number(s.minutes);
    if (!Number.isFinite(minutes) || minutes < MIN_INTERVAL_MINUTES) throw new Error(`An automation runs at most every ${MIN_INTERVAL_MINUTES} minutes.`);
    return { kind: "every", minutes: Math.min(Math.round(minutes), 7 * 24 * 60) };
  }
  if (s.kind === "daily") {
    const time = str(s.time, 5);
    if (!TIME.test(time)) throw new Error("Give the time as HH:MM, for example 09:00.");
    const days = Array.isArray(s.days) ? [...new Set(s.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
    return { kind: "daily", time, days };
  }
  throw new Error("Pick when it runs: every so many minutes, or at a time of day.");
}

/** Checks a client's automation (the boundary: it comes over IPC, stdio or a socket). */
export function checkInput(v: unknown): AutomationInput {
  const a = (v ?? {}) as Partial<Record<keyof AutomationInput, unknown>>;
  const name = str(a.name, 80);
  const prompt = str(a.prompt, 20_000);
  if (!name) throw new Error("Give the automation a name.");
  // Kept as typed inside (it is approved character for character); one too long is refused at the approval.
  const command = typeof a.command === "string" ? a.command.trim() : "";
  if (!prompt && !command) throw new Error("Write what the agent should do on each run, or a command to run.");
  const ctx = a.ctx as RunContext | undefined;
  if (!ctx || typeof ctx !== "object" || typeof ctx.model !== "string" || !ctx.model || typeof ctx.project?.id !== "string" || typeof ctx.project.root !== "string")
    throw new Error("Pick the project and the model it runs with.");
  const mode = a.mode === "auto-edit" || a.mode === "full-auto" || a.mode === "ask" ? a.mode : "auto-edit";
  return {
    ...(typeof a.id === "string" && a.id ? { id: a.id.slice(0, 64) } : {}),
    name,
    prompt,
    command: command || undefined,
    ctx,
    mode,
    schedule: checkSchedule(a.schedule),
    enabled: a.enabled !== false,
    worktree: a.worktree === true,
  };
}

/** A schedule in a few words, for lists. */
export function describeSchedule(s: Schedule): string {
  const t = translator("code");
  if (s.kind === "every") return s.minutes % 60 === 0 ? t("automationRules.everyHours", { count: s.minutes / 60 }) : t("automationRules.everyMinutes", { count: s.minutes });
  const all = !s.days.length || s.days.length === 7;
  const weekdays = s.days.join() === "1,2,3,4,5";
  // 2026-11-01 was a Sunday: day d of the week is the 1st + d.
  const days = formatter().list(s.days.map((d) => formatter().dateTime(Date.UTC(2026, 10, 1 + d, 12), { weekday: "short", timeZone: "UTC" })), "unit");
  return t("automationRules.daily", { which: all ? "all" : weekdays ? "weekdays" : "some", days, time: s.time });
}
