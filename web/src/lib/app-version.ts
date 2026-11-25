/**
 * Which build of the web app this tab runs (docs/product/web.md#updates). Each `next build` bakes a new
 * id into both the page code and the server (`NEURALGTR_BUILD` in next.config.ts); a tab opened
 * before a deploy keeps the old id while /api/version answers with the new one, and the chat then
 * offers a reload. Without this an old tab keeps running old code against the new server.
 */
export const BUILD_ID = process.env.NEURALGTR_BUILD ?? "";

/** How often an open tab asks the server for its build (it also asks when the tab comes back into view). */
export const VERSION_CHECK_MS = 5 * 60_000;

/** True when the server runs a different build than this tab (unknown ids never count). */
export function isStale(mine: string, served: unknown): boolean {
  return Boolean(mine) && typeof served === "string" && Boolean(served) && served !== mine;
}

/** Asks the server which build it runs; null when it can't tell (offline, an old server). */
export async function fetchServedBuild(): Promise<string | null> {
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { build?: unknown };
    return typeof json.build === "string" ? json.build : null;
  } catch {
    return null;
  }
}
