import { connection } from "next/server";

import { INSTALL_TARGET } from "@/lib/analytics/installs";
import { releaseNotes } from "@/lib/changelog/release-notes";
import { loadReleases } from "@/lib/server/changelog";

/**
 * GET /updates/desktop/<platform>-<arch>/notes.json?v=<running>: what is new, for the desktop app after an update
 * (lib/changelog/release-notes.ts). The request carries only the app's version and system; nothing is stored. The same
 * for everyone, so a CDN may keep it for a few minutes.
 */
export async function GET(request: Request, { params }: { params: Promise<{ target: string }> }) {
  await connection();
  const list = await loadReleases();
  // GitHub unreachable: a 503 makes the app ask again later instead of thinking there is nothing new.
  if (list.status !== "ok") return new Response("The notes are unavailable right now.", { status: 503, headers: { "Cache-Control": "no-store" } });
  const notes = INSTALL_TARGET.test((await params).target) ? releaseNotes(list.releases, new URL(request.url).searchParams.get("v")) : null;
  const headers = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" };
  return notes ? Response.json(notes, { headers }) : new Response("Not found", { status: 404, headers });
}
