import { gate, searchLimit } from "@/lib/server/accounts/http";
import { ownSearch, type HostedSearch } from "@/lib/server/web-search";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** SearXNG's parameters the search layer uses (lib/search/hits.ts `freshParams`); anything else a caller sends is dropped. */
const ALLOWED: Record<string, RegExp> = { categories: /^news$/, time_range: /^(?:day|week|month|year)$/ };

/**
 * One web search with this deployment's search server, for NeuralGTR Desktop (docs/product/search.md#in-the-desktop-app):
 * the app's own server plans the search and reads the pages; only the query comes here. Nothing about it is kept or
 * logged. It costs nothing per search, but the search engines behind it block a server that asks too much, so it has
 * a limit of its own per account, or per network for guests.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  try {
    const body = (await request.json().catch(() => null)) as { query?: unknown; extra?: unknown } | null;
    const query = typeof body?.query === "string" ? body.query.trim().slice(0, 500) : "";
    if (!query) return Response.json({ error: "A query is required." }, { status: 400 });
    const limited = searchLimit(request, who.user);
    if (limited) return limited;
    const given = body?.extra && typeof body.extra === "object" ? (body.extra as Record<string, unknown>) : {};
    const extra = Object.fromEntries(Object.entries(ALLOWED).flatMap(([k, ok]) => (typeof given[k] === "string" && ok.test(given[k]) ? [[k, given[k]]] : [])));
    try {
      const hits = (await ownSearch(query, request.signal, extra))
        .slice(0, 30)
        .map((h) => ({ url: h.url, title: h.title, content: h.content?.slice(0, 1000), publishedDate: h.publishedDate }));
      return Response.json({ hits } satisfies HostedSearch, { headers: { "Cache-Control": "no-store" } });
    } catch {
      // Never the search server's own words: its address has a secret path (docs/operations/hosting.md#the-searxng-vm).
      return Response.json({ error: errorText("search.hostedDown") }, { status: 502 });
    }
  } finally {
    who.release();
  }
}
