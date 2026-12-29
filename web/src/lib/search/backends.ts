/**
 * Web search backends (docs/product/search.md#search-backends): SearXNG (ours, self-hosted, the default), the user's
 * own SearXNG at an address they give, or a paid search API with the user's own key. The choice and the key are kept in this browser (lib/search/device-search.ts)
 * and go with each request in the `X-NeuralGTR-Search` header, like a device provider key; the server never stores
 * them. Shared by the browser and the server.
 */

export type SearchBackendKind = "exa" | "tavily" | "firecrawl" | "parallel" | "brave" | "serper" | "jina" | "linkup" | "perplexity" | "kagi";

export interface SearchBackendPreset {
  label: string;
  /** Where people get a key. */
  keysUrl: string;
  /** The price per search as the provider lists it (their page has the current one). */
  price: string;
}

export const SEARCH_BACKENDS: Record<SearchBackendKind, SearchBackendPreset> = {
  exa: { label: "Exa", keysUrl: "https://dashboard.exa.ai/api-keys", price: "about $5 per 1,000 searches" },
  tavily: { label: "Tavily", keysUrl: "https://app.tavily.com", price: "1 credit per search (1,000 free a month, then about $0.008)" },
  firecrawl: { label: "Firecrawl", keysUrl: "https://www.firecrawl.dev/app/api-keys", price: "2 credits per 10 results" },
  parallel: { label: "Parallel", keysUrl: "https://platform.parallel.ai", price: "about $1–5 per 1,000 searches, by mode" },
  brave: { label: "Brave Search", keysUrl: "https://api-dashboard.search.brave.com/app/keys", price: "about $5 per 1,000 searches (monthly free credit)" },
  serper: { label: "Serper (Google results)", keysUrl: "https://serper.dev/api-key", price: "about $0.30–1 per 1,000 searches (2,500 free)" },
  jina: { label: "Jina Search", keysUrl: "https://jina.ai/api-dashboard/key-manager", price: "paid in tokens (10 million free with a new key)" },
  linkup: { label: "Linkup", keysUrl: "https://app.linkup.so", price: "about €5 per 1,000 standard searches" },
  perplexity: { label: "Perplexity Search", keysUrl: "https://www.perplexity.ai/account/api/keys", price: "about $5 per 1,000 searches" },
  kagi: { label: "Kagi", keysUrl: "https://kagi.com/settings/api", price: "about $25 per 1,000 searches (Kagi's API is invite-only)" },
};

export const SEARCH_BACKEND_KINDS = Object.keys(SEARCH_BACKENDS) as SearchBackendKind[];

/** A search API with the user's key, or the user's own SearXNG (`url`: its address, without `/search`). */
export type SearchBackend = { kind: SearchBackendKind; key: string } | { kind: "searxng"; url: string };

/** The backend's name as the user sees it. */
export const searchBackendLabel = (b: SearchBackend): string => (b.kind === "searxng" ? "SearXNG" : SEARCH_BACKENDS[b.kind].label);

/**
 * A SearXNG address as typed ("searx.example.org", "http://127.0.0.1:8888/search"): http(s), no user name or
 * password, without the trailing `/search` or slash. Null when it isn't one. Which hosts the server may reach is
 * checked where it fetches (lib/server/search-backends.ts), not here.
 */
export function normalizeSearxngUrl(raw: string): string | null {
  const typed = raw.trim();
  if (!typed || typed.length > 500 || /\s/.test(typed)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || !url.hostname) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/search$/, "")}`;
}

export const SEARCH_HEADER = "x-neuralgtr-search";

/** A backend someone typed or sent; null when it isn't one (then SearXNG is used). */
export function normalizeSearchBackend(input: unknown): SearchBackend | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  if (o.kind === "searxng") {
    const url = typeof o.url === "string" ? normalizeSearxngUrl(o.url) : null;
    return url ? { kind: "searxng", url } : null;
  }
  const kind = o.kind as SearchBackendKind;
  const key = typeof o.key === "string" ? o.key.trim() : "";
  if (!SEARCH_BACKEND_KINDS.includes(kind) || !key || key.length > 400 || /\s/.test(key)) return null;
  return { kind, key };
}

/** The backend as the header value (base64url JSON, key or address included). */
export function encodeSearchBackend(b: SearchBackend): string {
  const bytes = new TextEncoder().encode(JSON.stringify(b));
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The header back to a backend; anything malformed is null (SearXNG). */
export function decodeSearchBackend(header: string | null): SearchBackend | null {
  if (!header || header.length > 2000) return null;
  try {
    const bin = atob(header.replace(/-/g, "+").replace(/_/g, "/"));
    return normalizeSearchBackend(JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))));
  } catch {
    return null;
  }
}
