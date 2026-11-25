import { adminHandler, json } from "@/lib/server/accounts/http";
import { healthReport } from "@/lib/server/health";

/** Service health, the database and the web processes (docs/product/admin.md#system-health). */
export const GET = adminHandler("system.view", async () => json(await healthReport()));
