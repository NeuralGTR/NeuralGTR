import "server-only";

/** Base URL of the NeuralGTR model server (`neuralgtr serve`). Server-side only. */
export const MODEL_API_URL = (process.env.NEURALGTR_API_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");

/** SearXNG instance the web search layer queries (`searxng/docker-compose.yml`). */
export const SEARXNG_URL = (process.env.NEURALGTR_SEARXNG_URL ?? "http://127.0.0.1:8888").replace(/\/$/, "");

/** Characters of page excerpts given to the model per search (keep well under its context window). */
export const SEARCH_CHARS = Number(process.env.NEURALGTR_SEARCH_CHARS) || 6000;

/** How many result pages are fetched and read per search. */
export const SEARCH_PAGES = Number(process.env.NEURALGTR_SEARCH_PAGES) || 5;

/** Local whisper.cpp server for voice input (`scripts/serve/whisper.sh`); the browser's recognizer is the fallback. */
export const WHISPER_URL = (process.env.NEURALGTR_WHISPER_URL ?? "http://127.0.0.1:8178").replace(/\/$/, "");
