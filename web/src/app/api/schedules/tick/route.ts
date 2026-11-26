import { timingSafeEqual } from "node:crypto";

import { runDue } from "@/lib/server/schedules/runner";
import { scheduledChatsEnabled } from "@/lib/server/schedules/store";

/**
 * Runs the scheduled chats that are due (docs/product/web.md#scheduled-chats), for hosts that stop an idle server
 * (Modal), where the in-process ticker can't be relied on: a cron calls this with `Authorization: Bearer
 * NEURALGTR_CRON_SECRET`. 404 without that secret set, or with scheduled chats off.
 */
export async function POST(request: Request) {
  const secret = process.env.NEURALGTR_CRON_SECRET?.trim();
  if (!secret || !scheduledChatsEnabled()) return Response.json({ error: "Not found." }, { status: 404 });
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return Response.json({ error: "Not allowed." }, { status: 401 });
  // The runs can take minutes (a GPU waking); the cron only needs to know the tick started.
  void runDue().catch((e) => console.error("schedules:", e instanceof Error ? e.message : e));
  return Response.json({ ok: true });
}
