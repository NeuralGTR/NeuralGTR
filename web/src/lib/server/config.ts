import "server-only";

/**
 * Model servers, comma-separated (`NEURALGTR_API_URLS`): `neuralgtr serve` on :8000, a
 * GGUF export via `scripts/serve/gguf.sh` on :8090 and a third-party open model on :8092 by default. The model picker lists the
 * models of every reachable server and each request goes to the server of its model.
 * `NEURALGTR_API_URL` (one server) still works.
 */
export const MODEL_API_URLS = (process.env.NEURALGTR_API_URLS ?? process.env.NEURALGTR_API_URL ?? "http://127.0.0.1:8000,http://127.0.0.1:8090,http://127.0.0.1:8092")
  .split(",")
  .map((u) => u.trim().replace(/\/$/, ""))
  .filter(Boolean);

/** The first model server (used when a model id is unknown). */
export const MODEL_API_URL = MODEL_API_URLS[0];

/** SearXNG instance the web search layer queries (`searxng/docker-compose.yml`). */
export const SEARXNG_URL = (process.env.NEURALGTR_SEARXNG_URL ?? "http://127.0.0.1:8888").replace(/\/$/, "");

/**
 * Characters of page excerpts given to the model per search. The model reads them before its
 * first word (a 9B model on a laptop reads about 170 tokens/s, so 4,000 characters cost about 6 s).
 */
export const SEARCH_CHARS = Number(process.env.NEURALGTR_SEARCH_CHARS) || 4000;

/** How many result pages are fetched and read per search. */
export const SEARCH_PAGES = Number(process.env.NEURALGTR_SEARCH_PAGES) || 5;

/** Local whisper.cpp server for voice input (`scripts/serve/whisper.sh`); the browser's recognizer is the fallback. */
export const WHISPER_URL = (process.env.NEURALGTR_WHISPER_URL ?? "http://127.0.0.1:8178").replace(/\/$/, "");

/** Embedding server for document search (`scripts/serve/embed.sh`); keyword search is the fallback. */
export const EMBED_URL = (process.env.NEURALGTR_EMBED_URL ?? "http://127.0.0.1:8091").replace(/\/$/, "");
