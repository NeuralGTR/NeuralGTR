/**
 * Model server list parsing and fallback rules (pure, so they can be tested; used by
 * `lib/server/models.ts`).
 *
 * `NEURALGTR_API_URLS` is comma-separated, in order of preference. An entry may end in
 * `#model-id[;model-id...]`: the web app then takes those as the server's models without
 * asking it, so listing models never wakes a server that scales to zero (a Modal GPU).
 * A declared id may end in `@tokens`, the context that server was started with
 * (`url#gtr-1-9b-ft-chat@32768`), so the app fits chats to it without asking, and `+vision`
 * when that server reads images with it (`url#qwen3.8-27b@65536+vision`), `+video` when it
 * watches videos too (docs/product/web.md#video). The fragment
 * is never sent to the server.
 */
export interface ModelServerEntry {
  url: string;
  /** Models declared in the entry; `undefined` means ask the server (`GET /v1/models`). */
  models?: string[];
  /** Declared context windows (tokens) of those models, by id. */
  contexts?: Record<string, number>;
  /** Declared models the server reads images with (`+vision`). */
  vision?: string[];
  /** Declared models the server watches videos with (`+video`). */
  video?: string[];
}

export function parseServers(value: string): ModelServerEntry[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [url, fragment] = s.split("#", 2);
      const models: string[] = [];
      const contexts: Record<string, number> = {};
      const vision: string[] = [];
      const video: string[] = [];
      for (const part of fragment?.split(";") ?? []) {
        const [spec, ...flags] = part.trim().split("+");
        const [id, ctx] = spec.split("@", 2);
        if (!id) continue;
        models.push(id);
        if (flags.includes("vision")) vision.push(id);
        if (flags.includes("video")) video.push(id);
        const n = Number(ctx);
        if (ctx && Number.isInteger(n) && n > 0) contexts[id] = n;
      }
      return {
        url: url.replace(/\/$/, ""),
        ...(models.length ? { models } : {}),
        ...(Object.keys(contexts).length ? { contexts } : {}),
        ...(vision.length ? { vision } : {}),
        ...(video.length ? { video } : {}),
      };
    });
}

/**
 * The context to fit a chat to when several servers serve one id: the smallest one, since
 * any of them may take the request (a fallback started with a shorter context would
 * otherwise reject a long chat).
 */
export function smallestContext(values: (number | undefined)[]): number | undefined {
  const known = values.filter((v): v is number => typeof v === "number" && v > 0);
  return known.length ? Math.min(...known) : undefined;
}

/**
 * Research models (docs/product/web.md#research-models): tiny models for experiments with the
 * training pipeline, not for everyday chat. `gtr-*-nano` and `smoke` (the pipeline check) ids always are; more can be listed
 * in `NEURALGTR_RESEARCH_MODELS` (comma-separated ids). The picker keeps them apart, warns
 * before using one and never picks one by itself.
 */
export function isResearchModel(id: string, extra: readonly string[] = []): boolean {
  return /^(gtr-\d+-nano|smoke)(-|$)/.test(id) || extra.includes(id);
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
 * llama-server answers 503 "Loading model" while a scale-to-zero GPU starts up (docs/operations/hosting.md):
 * the request is worth repeating in a few seconds rather than failing.
 */
export function isLoadingModel(status: number, body: string): boolean {
  return status === 503 && /loading model/i.test(body);
}

/** How long a chat waits for a waking GPU to load its model before giving up. */
export const LOADING_WAIT_MS = 5 * 60_000;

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
