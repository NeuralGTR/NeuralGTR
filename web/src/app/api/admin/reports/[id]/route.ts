import { adminRoute, body, json } from "@/lib/server/accounts/http";
import { resolveReport } from "@/lib/server/sharing/store";

type P = { id: string };

/** Closes a report: `{action: "dismiss" | "remove_message" | "remove_chat", note?}`. */
export const POST = adminRoute<P>("reports.resolve", async ({ request, user, client }, { id }) => {
  const b = await body<{ action?: unknown; note?: unknown }>(request);
  await resolveReport(id, user, b.action, b.note, client);
  return json({ ok: true });
});
