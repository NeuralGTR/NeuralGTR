import { body, json, rateLimit, userRoute } from "@/lib/server/accounts/http";
import { AccountError } from "@/lib/server/accounts/store";
import { runDue } from "@/lib/server/schedules/runner";
import { deleteSchedule, runSoon, scheduledChatsEnabled, setPaused } from "@/lib/server/schedules/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

type P = { id: string };

const enabled = () => {
  if (!scheduledChatsEnabled()) throw new AccountError(errorText("schedules.off"), 404);
};

/** PATCH {paused}: pauses or resumes one of your schedules. */
export const PATCH = userRoute<P>(async ({ request, user }, { id }) => {
  enabled();
  rateLimit(`schedules-write:${user.id}`, 30, 60_000);
  const b = await body<{ paused?: unknown }>(request);
  if (typeof b.paused !== "boolean") throw new AccountError("paused must be true or false.", 400);
  return json({ schedule: await setPaused(user.id, id, b.paused) });
});

/** POST: runs it now (still under the daily cap); the reply arrives like a scheduled one. */
export const POST = userRoute<P>(async ({ user }, { id }) => {
  enabled();
  rateLimit(`schedules-write:${user.id}`, 30, 60_000);
  await runSoon(user.id, id);
  void runDue().catch((e) => console.error("schedules:", e instanceof Error ? e.message : e));
  return json({ ok: true });
});

/** DELETE: removes it and its runs; the chat it filled stays. */
export const DELETE = userRoute<P>(async ({ user }, { id }) => {
  enabled();
  await deleteSchedule(user.id, id);
  return json({ ok: true });
});
