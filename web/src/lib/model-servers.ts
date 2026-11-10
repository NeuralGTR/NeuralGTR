/**
 * Model server list parsing and fallback rules (pure, so they can be tested; used by
 * `lib/server/models.ts`).
 *
 * `NEURALGTR_API_URLS` is comma-separated, in order of preference. An entry may end in
 * `#model-id[;model-id...]`: the web app then takes those as the server's models without
 * asking it, so listing models never wakes a server that scales to zero (a Modal GPU).
 * The fragment is never sent to the server.
 */
export interface ModelServerEntry {
  url: string;
  /** Models declared in the entry; `undefined` means ask the server (`GET /v1/models`). */
  models?: string[];
}

export function parseServers(value: string): ModelServerEntry[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [url, fragment] = s.split("#", 2);
      const models = fragment
        ?.split(";")
        .map((m) => m.trim())
        .filter(Boolean);
      return { url: url.replace(/\/$/, ""), ...(models?.length ? { models } : {}) };
    });
}

/**
 * Whether a failed reply from one server should be retried on the next server for the
 * same model: server errors, rate limits and "payment required" (free credits used up).
 * Client errors (a bad request) would fail the same way everywhere, so they are returned.
 */
export function shouldFallback(status: number): boolean {
  return status >= 500 || status === 429 || status === 402;
}

/**
 * Servers in order for each model id: every server that serves an id gets it, in the
 * order of `NEURALGTR_API_URLS`, so the first is tried first and the rest are fallbacks.
 */
export function routeTable(results: { url: string; ids: string[] | null }[]): Map<string, string[]> {
  const routes = new Map<string, string[]>();
  for (const { url, ids } of results) {
    for (const id of ids ?? []) routes.set(id, [...(routes.get(id) ?? []), url]);
  }
  return routes;
}
