import "server-only";

import { connection } from "next/server";

import { appAnswer, type AppFeed, appRelease } from "@/lib/changelog/native-feed";

import { loadReleases, releaseFileText } from "./changelog";

const unavailable = () => new Response("Updates are unavailable right now.", { status: 503, headers: { "Cache-Control": "no-store" } });

/**
 * What the desktop app's update check is answered (lib/changelog/native-feed.ts, docs/product/desktop-core.md#the-served-feed). 404 while no
 * release has this answer. Nothing about who asks is read or stored.
 */
export async function answerAppFeed(feed: AppFeed): Promise<Response> {
  await connection();
  const list = await loadReleases();
  if (list.status !== "ok") return unavailable();
  const cache = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" };
  const found = appRelease(list.releases, feed);
  if (!found) return new Response("Not found", { status: 404, headers: cache });
  const text = await releaseFileText(found.url);
  if (text === null) return unavailable();
  const answer = appAnswer(text, found.release, feed);
  if (!answer) {
    console.error(`The app's update answer in ${found.release.tag} isn't that release's own, so it isn't offered.`);
    return new Response("Not found", { status: 404, headers: cache });
  }
  return Response.json(answer, { headers: cache });
}
