import { BUNDLED_CATALOG } from "@/lib/models/local-catalog";

/**
 * GET /updates/desktop/local-models.json: the local models NeuralGTR recommends (lib/models/local-catalog.ts), for desktop
 * apps older than this deploy to learn about newer models (desktop/src/local-catalog.ts,
 * docs/product/local-models.md#the-recommended-list). The same for everyone; the request carries nothing and nothing is
 * stored, so a CDN may keep it. It reads nothing from the request, so it is prerendered at build time.
 */
export function GET() {
  return Response.json(BUNDLED_CATALOG, { headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400" } });
}
