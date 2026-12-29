import "server-only";

import { cacheLife } from "next/cache";

import { NGTR_PACKAGE } from "@/lib/ngtr-package";

/**
 * npm's own count of `ngtr` downloads in the last 7 days, by version, most first (docs/product/admin.md#app-installs);
 * null when npm couldn't be reached. Free and public; kept for an hour, a failure for five minutes.
 */
export async function ngtrDownloads(): Promise<{ version: string; downloads: number }[] | null> {
  "use cache";
  try {
    const res = await fetch(`https://api.npmjs.org/versions/${encodeURIComponent(NGTR_PACKAGE)}/last-week`, {
      headers: { "User-Agent": "NeuralGTR-website" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`npm answered ${res.status}`);
    const { downloads } = (await res.json()) as { downloads?: Record<string, unknown> };
    if (!downloads || typeof downloads !== "object") throw new Error("npm sent no downloads");
    cacheLife({ stale: 300, revalidate: 3_600, expire: 86_400 });
    return Object.entries(downloads)
      .map(([version, n]) => ({ version, downloads: Number(n) || 0 }))
      .filter((v) => v.downloads > 0)
      .sort((a, b) => b.downloads - a.downloads);
  } catch (err) {
    console.warn(`npm downloads failed: ${err instanceof Error ? err.message : String(err)}`);
    cacheLife({ stale: 60, revalidate: 300, expire: 600 });
    return null;
  }
}
