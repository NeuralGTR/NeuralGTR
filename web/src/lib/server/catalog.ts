import "server-only";

import { parseCatalog, type Catalog } from "@/lib/models/catalog";
import { MODEL_CATALOG_URL } from "@/lib/server/config";

/**
 * The model catalog on the server (lib/models/catalog.ts): fetched from models.dev on first use and again once a day,
 * kept in memory. Nothing about the user goes with the request. When it can't be fetched, the last copy is used (or
 * none, and external models show what their provider lists), and it is tried again after a few minutes.
 */

const REFRESH = 24 * 60 * 60_000;
const RETRY = 5 * 60_000;
const TIMEOUT = 15_000;
/** The whole database is about 7 MB; past this something is wrong. */
const MAX_BYTES = 40_000_000;

let current: { catalog: Catalog; at: number } | null = null;
let failedAt = 0;
let loading: Promise<Catalog | null> | null = null;

async function load(): Promise<Catalog | null> {
  try {
    const res = await fetch(MODEL_CATALOG_URL, { signal: AbortSignal.timeout(TIMEOUT), cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("too large");
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error("too large");
    const catalog = parseCatalog(JSON.parse(text));
    if (!Object.keys(catalog.providers).length) throw new Error("no providers in it");
    current = { catalog, at: Date.now() };
    return catalog;
  } catch (e) {
    failedAt = Date.now();
    console.warn(`Model catalog: couldn't load ${MODEL_CATALOG_URL} (${e instanceof Error ? e.message : String(e)})`);
    return current?.catalog ?? null;
  } finally {
    loading = null;
  }
}

/**
 * The catalog, or null when it is off or has never loaded. A stale copy is returned at once while a fresh one loads;
 * only the very first call waits, and at most `wait` ms (so a slow catalog never holds up the model list for long).
 */
export async function modelCatalog(wait = 3000): Promise<Catalog | null> {
  if (!MODEL_CATALOG_URL) return null;
  const now = Date.now();
  const due = (!current || now - current.at > REFRESH) && now - failedAt > RETRY;
  if (due && !loading) loading = load();
  if (current || !loading) return current?.catalog ?? null;
  const pending = loading;
  return Promise.race([pending, new Promise<null>((r) => setTimeout(() => r(null), wait))]);
}
