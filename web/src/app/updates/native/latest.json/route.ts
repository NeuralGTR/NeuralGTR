import { connection } from "next/server";

import { belongs, nativeRelease } from "@/lib/changelog/native-feed";
import { loadReleases, releaseFileText } from "@/lib/server/changelog";

const unavailable = () => new Response("Updates are unavailable right now.", { status: 503, headers: { "Cache-Control": "no-store" } });

/**
 * GET /updates/native/latest.json: the native desktop app's update feed (lib/changelog/native-feed.ts,
 * docs/product/desktop-core.md#the-served-feed). 404 while no release has the native app. Nothing about who asks is read or stored.
 */
export async function GET() {
  await connection();
  const list = await loadReleases();
  if (list.status !== "ok") return unavailable();
  const cache = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" };
  const found = nativeRelease(list.releases);
  if (!found) return new Response("Not found", { status: 404, headers: cache });
  const text = await releaseFileText(found.url);
  if (text === null) return unavailable();
  if (!belongs(text, found.release)) {
    console.error(`The native app's update answer in ${found.release.tag} isn't that release's own, so it isn't offered.`);
    return new Response("Not found", { status: 404, headers: cache });
  }
  return new Response(text, { headers: { ...cache, "Content-Type": "application/json; charset=utf-8" } });
}
