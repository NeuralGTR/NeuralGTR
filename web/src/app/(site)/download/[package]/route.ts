import { connection } from "next/server";

import { downloadTarget, isDownloadPackage } from "@/lib/changelog/downloads";
import { releasesUrl } from "@/lib/changelog/changelog";
import { loadReleases } from "@/lib/server/changelog";

/**
 * GET /download/<package>: a redirect to that file of the latest release, so the download page's buttons start the
 * download at once (lib/changelog/downloads.ts). When GitHub can't be reached, the releases page on GitHub instead.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ package: string }> }) {
  await connection();
  const { package: pkg } = await params;
  if (!isDownloadPackage(pkg)) return new Response("Not found", { status: 404 });
  const list = await loadReleases();
  const to = (list.status === "ok" ? downloadTarget(list.releases, pkg) : null) ?? releasesUrl();
  if (!to) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" } });
}
