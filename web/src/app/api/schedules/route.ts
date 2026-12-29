import { body, json, rateLimit, userHandler } from "@/lib/server/accounts/http";
import { AccountError } from "@/lib/server/accounts/store";
import { ensureTicker } from "@/lib/server/schedules/runner";
import {
  createSchedule,
  listSchedules,
  MAX_SCHEDULES,
  RUNS_PER_DAY,
  runsSince,
  scheduledChatsEnabled,
} from "@/lib/server/schedules/store";
import { parseScheduleInput } from "@/lib/schedules/schedules";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Scheduled chats (docs/product/web.md#scheduled-chats), signed-in users only. GET ?since=MS: the schedules, the runs
 * made since then (for the browser to add to the chats) and the limits; `{ enabled: false }` when this server doesn't
 * run them. POST: makes one.
 */
export const GET = userHandler(async ({ request, user }) => {
  if (!scheduledChatsEnabled()) return json({ enabled: false });
  ensureTicker();
  rateLimit(`schedules:${user.id}`, 120, 60_000);
  const since = Number(new URL(request.url).searchParams.get("since")) || 0;
  return json(
    {
      enabled: true,
      schedules: await listSchedules(user.id),
      runs: await runsSince(user.id, since),
      limits: { schedules: MAX_SCHEDULES, runsPerDay: RUNS_PER_DAY },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

export const POST = userHandler(async ({ request, user }) => {
  if (!scheduledChatsEnabled()) throw new AccountError(errorText("schedules.off"), 404);
  rateLimit(`schedules-write:${user.id}`, 30, 60_000);
  const input = parseScheduleInput(await body(request));
  if (typeof input === "string") throw new AccountError(input, 400);
  return json({ schedule: await createSchedule(user.id, input) });
});
