import { connection } from "next/server";

import { feedAnswer } from "@/lib/changelog/update-feed";
import { accountsMode } from "@/lib/server/accounts/http";
import { getSettings } from "@/lib/server/accounts/store";
import { loadReleases, releaseFileText } from "@/lib/server/changelog";

/**
 * GET /updates/desktop/<platform>-<arch>/<file>: the desktop app's update feed, from the latest GitHub Release
 * (lib/changelog/update-feed.ts, docs/product/desktop.md#updates). The request carries only the app's version and
 * system; nothing is stored. The same for everyone, so a CDN may keep it for a few minutes.
 */
export async function GET(request: Request, { params }: { params: Promise<{ target: string; file: string }> }) {
  await connection();
  const { target, file } = await params;
  const list = await loadReleases();
  // GitHub unreachable: a 503 makes the app try again at its next check instead of thinking it's current.
  if (list.status !== "ok") return new Response("Updates are unavailable right now.", { status: 503, headers: { "Cache-Control": "no-store" } });
  const answer = feedAnswer(list.releases, target, file, new URL(request.url).searchParams.get("v"), file === "latest.json" ? await rollout() : undefined);
  const cache = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" };
  switch (answer.kind) {
    case "json":
      return Response.json(answer.body, { headers: cache });
    case "redirect":
      return new Response(null, { status: 302, headers: { ...cache, Location: answer.url } });
    case "file": {
      const text = await releaseFileText(answer.url);
      if (text === null) return new Response("Updates are unavailable right now.", { status: 503, headers: { "Cache-Control": "no-store" } });
      return new Response(text, { headers: { ...cache, "Content-Type": "text/plain; charset=utf-8" } });
    }
    case "not-found":
      return new Response("Not found", { status: 404, headers: cache });
  }
}

/** The admin console's rollout settings; none without accounts or when the database doesn't answer (the app then waits its default week). */
async function rollout(): Promise<{ days: number; releasedToAll: string | null } | undefined> {
  if (accountsMode() === "off") return undefined;
  try {
    const s = await getSettings();
    return { days: s.updateRolloutDays, releasedToAll: s.updateReleasedToAll };
  } catch {
    return undefined;
  }
}
