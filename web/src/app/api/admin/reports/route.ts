import { adminHandler, json } from "@/lib/server/accounts/http";
import { listReports } from "@/lib/server/sharing/store";

/** Reports about shared chats; `?status=open` (default), `resolved`, `dismissed` or `all`. */
export const GET = adminHandler(({ request }) => json({ items: listReports(new URL(request.url).searchParams.get("status") ?? "open") }));
