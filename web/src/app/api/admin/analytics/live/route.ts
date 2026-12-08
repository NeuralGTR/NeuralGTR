import { live } from "@/lib/server/analytics/store";
import { adminHandler, json } from "@/lib/server/accounts/http";

/** Visitors in the last 5 minutes, for the console's live count. */
export const GET = adminHandler("analytics.view", async () => json(await live()));
