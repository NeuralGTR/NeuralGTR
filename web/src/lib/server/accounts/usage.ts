import "server-only";

/** Per-user request limits and usage counts. */

import type { UsageDay, UsageSummary } from "@/lib/accounts/types";
import { all, count, get, run } from "./db";
import { accountSubject, allowanceStatus } from "./allowance";
import { DAY_MS, getSettings, type UserRow, utcDay } from "./core";

/** The daily request limit for a user: their own, else the site default (null = unlimited). Admins have none. */
export async function limitFor(user: UserRow): Promise<number | null> {
  if (user.role === "admin") return null;
  return user.daily_limit ?? (await getSettings()).dailyLimit;
}

export function requestsToday(userId: string): Promise<number> {
  return count("SELECT COALESCE(SUM(requests), 0) AS n FROM usage WHERE user_id = ? AND day = ?", userId, utcDay());
}

/** Counts one model request, before it runs (so stopped replies count too). */
export async function recordRequest(userId: string, model: string) {
  await run(
    `INSERT INTO usage (user_id, day, model, requests) VALUES (?, ?, ?, 1)
     ON CONFLICT (user_id, day, model) DO UPDATE SET requests = usage.requests + 1`,
    userId,
    utcDay(),
    model.slice(0, 120),
  );
}

/** Adds the token counts the model server reported at the end of a reply. */
export async function recordTokens(userId: string, model: string, prompt: number, completion: number) {
  await run(
    `INSERT INTO usage (user_id, day, model, prompt_tokens, completion_tokens) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, day, model) DO UPDATE SET prompt_tokens = usage.prompt_tokens + excluded.prompt_tokens,
       completion_tokens = usage.completion_tokens + excluded.completion_tokens`,
    userId,
    utcDay(),
    model.slice(0, 120),
    Math.max(0, prompt | 0),
    Math.max(0, completion | 0),
  );
}

export async function usageSummary(user: UserRow, days = 30): Promise<UsageSummary> {
  const since = utcDay(Date.now() - (days - 1) * DAY_MS);
  const rows = await all<{ day: string; requests: number; p: number; c: number }>(
    `SELECT day, SUM(requests) AS requests, SUM(prompt_tokens) AS p, SUM(completion_tokens) AS c
     FROM usage WHERE user_id = ? AND day >= ? GROUP BY day`,
    user.id,
    since,
  );
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const list: UsageDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = utcDay(Date.now() - i * DAY_MS);
    const r = byDay.get(day);
    list.push({ day, requests: r?.requests ?? 0, promptTokens: r?.p ?? 0, completionTokens: r?.c ?? 0 });
  }
  const t = (await get<{ r: number; p: number; c: number }>(
    "SELECT COALESCE(SUM(requests),0) AS r, COALESCE(SUM(prompt_tokens),0) AS p, COALESCE(SUM(completion_tokens),0) AS c FROM usage WHERE user_id = ?",
    user.id,
  ))!;
  return {
    today: list.at(-1)!.requests,
    limit: await limitFor(user),
    allowance: user.role === "admin" ? null : await allowanceStatus(accountSubject(user.id), false, await getSettings()),
    days: list,
    totals: { requests: t.r, promptTokens: t.p, completionTokens: t.c },
  };
}
