import { connection } from "next/server";

import { BUILD_ID } from "@/lib/app-version";

/**
 * GET /api/version: the build this server runs, so a tab opened before a deploy can tell it is
 * out of date and offer a reload (lib/app-version.ts, docs/product/web.md#updates). Nothing about the
 * user is read or stored.
 */
export async function GET() {
  await connection();
  return Response.json({ build: BUILD_ID }, { headers: { "Cache-Control": "no-store" } });
}
