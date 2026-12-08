import { staffOverview } from "@/lib/server/accounts/admin";
import { adminHandler, json } from "@/lib/server/accounts/http";
import { sessionSurface } from "@/lib/server/accounts/core";

/** Everyone on staff and who is signed in to the console right now. */
export const GET = adminHandler("staff.manage", async ({ sessionId }) =>
  json(await staffOverview(await sessionSurface(), sessionId)),
);
