import "server-only";

import { randomUUID } from "node:crypto";

import { isExternalModel, parseExternalId } from "@/lib/models/providers";
import { nextRun, parseCadence, type Cadence, type Schedule, type ScheduleInput, type ScheduleRun } from "@/lib/schedules/schedules";

import type { SearchInfo } from "@/types/chat";

import { all, count, get, run } from "../accounts/db";
import { AccountError } from "../accounts/store";
import { listModels } from "../models";
import { accountConnections } from "../providers/store";
import { decryptWith, encryptWith } from "../sharing/crypto";
import { userKey } from "../sync/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Scheduled chats' storage (docs/product/web.md#scheduled-chats): one row per schedule and one per run, in the
 * accounts database. The title, prompt and replies are encrypted with the account's own key, the one synced chats use
 * (docs/product/sync.md), with the row's identity as associated data. Plain: who owns it, the model id, the cadence
 * and the times the scheduler needs. Every rule (owner, how many, how often, the daily cap) is checked here.
 */

const flag = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * Off unless `NEURALGTR_SCHEDULED_CHATS=on` (it runs models on our servers on its own: see the cost note), and never
 * with accounts off (schedules live in the accounts database).
 */
export const scheduledChatsEnabled = () =>
  process.env.NEURALGTR_SCHEDULED_CHATS?.trim().toLowerCase() === "on" && process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase() !== "off";
/** Most schedules one account may have. */
export const MAX_SCHEDULES = flag("NEURALGTR_SCHEDULES_PER_USER", 10);
/** Most runs one account's schedules make in 24 hours, together (the cap on GPU time). */
export const RUNS_PER_DAY = flag("NEURALGTR_SCHEDULE_RUNS_PER_DAY", 12);
/** Runs are kept this long for devices to pick up; by then the chat (and sync) has them. */
export const RUNS_KEPT_MS = 30 * 24 * 3_600_000;
/** A run that held its schedule this long died with its process: the schedule is free again. */
export const STALE_RUN_MS = 15 * 60_000;
const DAY_MS = 24 * 3_600_000;

interface Row {
  id: string;
  user_id: string;
  chat_id: string;
  data: string;
  model: string;
  search: number;
  cadence: string;
  tz: string;
  paused: number;
  next_run_at: number | null;
  running_since: number | null;
  last_error: string;
  created_at: number;
}

/** A schedule as the runner needs it: decrypted, with its owner. */
export interface DueSchedule extends Schedule {
  userId: string;
}

const ctx = (userId: string, id: string) => `schedule:${userId}:${id}`;
const runCtx = (userId: string, id: string) => `schedule-run:${userId}:${id}`;

async function toSchedule(r: Row): Promise<DueSchedule> {
  const key = await userKey(r.user_id);
  const { title, prompt } = JSON.parse(decryptWith(key, r.data, ctx(r.user_id, r.id))) as { title: string; prompt: string };
  return {
    id: r.id,
    userId: r.user_id,
    chatId: r.chat_id,
    title,
    prompt,
    model: r.model,
    search: !!r.search,
    cadence: parseCadence(JSON.parse(r.cadence)) as Cadence,
    tz: r.tz,
    paused: !!r.paused,
    nextRunAt: r.paused ? null : r.next_run_at,
    lastError: r.last_error,
    createdAt: r.created_at,
  };
}

function strip(s: DueSchedule): Schedule {
  const { userId, ...rest } = s;
  void userId;
  return rest;
}

/**
 * The model must be one this account can reach with no browser: one of our servers' models, or a model on one of the
 * account's saved connections. Keys kept only in a browser never reach the server outside a request.
 */
async function checkModel(userId: string, model: string) {
  if (isExternalModel(model)) {
    const conn = parseExternalId(model)?.connectionId;
    if (!(await accountConnections(userId)).some((c) => c.id === conn)) {
      throw new AccountError(errorText("schedules.deviceKey"), 400);
    }
    return;
  }
  const { models } = await listModels();
  if (!models.some((m) => m.id === model)) throw new AccountError(errorText("schedules.modelNotServed"), 400);
}

export async function listSchedules(userId: string): Promise<Schedule[]> {
  const rows = await all<Row>("SELECT * FROM schedules WHERE user_id = ? ORDER BY created_at", userId);
  return Promise.all(rows.map(async (r) => strip(await toSchedule(r))));
}

async function owned(userId: string, id: string): Promise<Row> {
  const row = await get<Row>("SELECT * FROM schedules WHERE id = ? AND user_id = ?", id, userId);
  if (!row) throw new AccountError(errorText("schedules.noSuch"), 404);
  return row;
}

export async function createSchedule(userId: string, input: ScheduleInput, now = Date.now()): Promise<Schedule> {
  if ((await count("SELECT COUNT(*) AS n FROM schedules WHERE user_id = ?", userId)) >= MAX_SCHEDULES) {
    throw new AccountError(errorText("schedules.tooMany", { max: MAX_SCHEDULES }), 400);
  }
  await checkModel(userId, input.model);
  const id = randomUUID();
  const key = await userKey(userId);
  await run(
    `INSERT INTO schedules (id, user_id, chat_id, data, model, search, cadence, tz, paused, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    id,
    userId,
    input.chatId,
    encryptWith(key, JSON.stringify({ title: input.title, prompt: input.prompt }), ctx(userId, id)),
    input.model,
    input.search ? 1 : 0,
    JSON.stringify(input.cadence),
    input.tz,
    nextRun(input.cadence, input.tz, now),
    now,
    now,
  );
  return strip(await toSchedule(await owned(userId, id)));
}

/** Pauses or resumes a schedule; resuming picks its next time from now. */
export async function setPaused(userId: string, id: string, paused: boolean, now = Date.now()): Promise<Schedule> {
  const row = await owned(userId, id);
  const next = paused ? null : nextRun(parseCadence(JSON.parse(row.cadence)) as Cadence, row.tz, now);
  await run("UPDATE schedules SET paused = ?, next_run_at = ?, updated_at = ? WHERE id = ?", paused ? 1 : 0, next, now, id);
  return strip(await toSchedule(await owned(userId, id)));
}

/** Deletes a schedule and every run of it (the chat it filled stays, like any chat). */
export async function deleteSchedule(userId: string, id: string): Promise<void> {
  await owned(userId, id);
  await run("DELETE FROM schedules WHERE id = ? AND user_id = ?", id, userId);
}

/** "Run now": due at once (the runner picks it up), still under the daily cap. */
export async function runSoon(userId: string, id: string, now = Date.now()): Promise<void> {
  const row = await owned(userId, id);
  if (row.paused) throw new AccountError(errorText("schedules.resumeFirst"), 400);
  await run("UPDATE schedules SET next_run_at = ? WHERE id = ?", now, id);
}

/** Runs of this account's schedules in the last `RUNS_PER_DAY` window. */
export const runsToday = (userId: string, now = Date.now()) =>
  count("SELECT COUNT(*) AS n FROM schedule_runs WHERE user_id = ? AND at > ?", userId, now - DAY_MS);

/** Runs at or after `since` (ms), oldest first, for the browser to add to the chats (it skips ids it has). */
export async function runsSince(userId: string, since: number): Promise<ScheduleRun[]> {
  const rows = await all<{
    id: string;
    schedule_id: string;
    chat_id: string;
    at: number;
    data: string;
  }>(
    `SELECT r.id, r.schedule_id, s.chat_id, r.at, r.data FROM schedule_runs r JOIN schedules s ON s.id = r.schedule_id
     WHERE r.user_id = ? AND r.at >= ? ORDER BY r.at LIMIT 200`,
    userId,
    Math.max(0, Math.floor(since) || 0),
  );
  if (!rows.length) return [];
  const key = await userKey(userId);
  return rows.map((r) => {
    const d = JSON.parse(decryptWith(key, r.data, runCtx(userId, r.id))) as Omit<ScheduleRun, "id" | "scheduleId" | "chatId" | "at">;
    return {
      id: r.id,
      scheduleId: r.schedule_id,
      chatId: r.chat_id,
      at: r.at,
      ...d,
    };
  });
}

/**
 * Takes the schedules due at `now` (at most `limit`). Each is claimed with a conditional update, so when several
 * processes tick at once (the product and the admin console, or a restart), only one runs it.
 */
export async function claimDue(now: number, limit = 20): Promise<DueSchedule[]> {
  const rows = await all<Row>(
    `SELECT * FROM schedules WHERE paused = 0 AND next_run_at <= ? AND (running_since IS NULL OR running_since < ?)
     ORDER BY next_run_at LIMIT ?`,
    now,
    now - STALE_RUN_MS,
    limit,
  );
  const claimed: DueSchedule[] = [];
  for (const r of rows) {
    const got = await run(
      "UPDATE schedules SET running_since = ? WHERE id = ? AND (running_since IS NULL OR running_since < ?)",
      now,
      r.id,
      now - STALE_RUN_MS,
    );
    if (got) claimed.push(await toSchedule(r));
  }
  return claimed;
}

/**
 * Ends a run: saves its result (unless it was skipped) and frees the schedule with its next time. Old runs go
 * (RUNS_KEPT_MS). A schedule deleted while it ran is simply gone; nothing is saved for it.
 */
export async function finishRun(
  s: DueSchedule,
  result: {
    reply: string;
    error: string;
    search?: SearchInfo;
    skipped?: boolean;
  },
  now = Date.now(),
): Promise<ScheduleRun | null> {
  const next = nextRun(s.cadence, s.tz, now);
  const freed = await run(
    "UPDATE schedules SET running_since = NULL, next_run_at = CASE WHEN paused = 1 THEN NULL ELSE ?::bigint END, last_error = ?, updated_at = ? WHERE id = ?",
    next,
    result.error.slice(0, 300),
    now,
    s.id,
  );
  await run("DELETE FROM schedule_runs WHERE user_id = ? AND at < ?", s.userId, now - RUNS_KEPT_MS);
  if (!freed || result.skipped) return null;
  const id = randomUUID();
  const data = {
    prompt: s.prompt,
    reply: result.reply,
    error: result.error,
    model: s.model,
    ...(result.search ? { search: result.search } : {}),
  };
  await run(
    "INSERT INTO schedule_runs (id, schedule_id, user_id, at, ok, data) VALUES (?, ?, ?, ?, ?, ?)",
    id,
    s.id,
    s.userId,
    now,
    result.error ? 0 : 1,
    encryptWith(await userKey(s.userId), JSON.stringify(data), runCtx(s.userId, id)),
  );
  return { id, scheduleId: s.id, chatId: s.chatId, at: now, ...data };
}
