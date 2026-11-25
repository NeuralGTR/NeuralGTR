import { json, userHandler } from "@/lib/server/accounts/http";
import { securityActivity } from "@/lib/server/accounts/store";

/** The account's recent security activity (sign-ins, failed ones, new devices, changes), newest first. */
export const GET = userHandler(async ({ user }) => json({ events: await securityActivity(user.id, 50) }));
