import { adminStats } from "@/lib/server/accounts/admin";
import { adminHandler, json } from "@/lib/server/accounts/http";

export const GET = adminHandler("overview.view", async () => json(await adminStats()));
