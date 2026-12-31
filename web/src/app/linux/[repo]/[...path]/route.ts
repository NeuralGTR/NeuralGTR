import { connection } from "next/server";

import { linuxRepoAnswer } from "@/lib/changelog/linux-repo";
import { loadReleases } from "@/lib/server/changelog";

/**
 * GET /linux/<apt|rpm>/<path>, and /linux/desktop/<apt|rpm>/<path> for today's app (/linux/native/ for its version 0.7.0): the Linux package repositories, each path a redirect to a file of the latest GitHub
 * Release (lib/changelog/linux-repo.ts, docs/product/desktop.md#linux-repositories). apt and dnf follow redirects and
 * check the signatures themselves. The same for everyone, so a CDN may keep it for a few minutes.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ repo: string; path: string[] }> }) {
  await connection();
  const { repo, path } = await params;
  const list = await loadReleases();
  // GitHub unreachable: a 503 makes apt and dnf keep what they have and try again later.
  if (list.status !== "ok") return new Response("The repository is unavailable right now.", { status: 503, headers: { "Cache-Control": "no-store" } });
  const answer = linuxRepoAnswer(list.releases, repo, path);
  const cache = { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=3600" };
  if (answer.kind === "redirect") return new Response(null, { status: 302, headers: { ...cache, Location: answer.url } });
  return new Response("Not found", { status: 404, headers: cache });
}
