import "server-only";

import { parsePolicy } from "@/lib/content-policy";
import { parseServers } from "@/lib/model-servers";

/**
 * Model servers, comma-separated, in order of preference (`NEURALGTR_API_URLS`):
 * `neuralgtr serve` on :8000, a GGUF export via `scripts/serve/gguf.sh` on :8090 and a
 * third-party open model on :8092 by default. The model picker lists the models of every
 * reachable server; each request goes to the first server of its model and falls back to
 * the next one that serves the same id. `url#model-id` declares a server's model so it is
 * not asked (a scale-to-zero GPU stays asleep until a chat needs it; docs/hosting.md).
 * `NEURALGTR_API_URL` (one server) still works.
 */
export const MODEL_SERVERS = parseServers(
  process.env.NEURALGTR_API_URLS ?? process.env.NEURALGTR_API_URL ?? "http://127.0.0.1:8000,http://127.0.0.1:8090,http://127.0.0.1:8092",
);

/** `NEURALGTR_RESEARCH_MODELS`: more model ids to mark as research models (gtr-*-nano and smoke always are). */
export const RESEARCH_MODELS = (process.env.NEURALGTR_RESEARCH_MODELS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** Server URLs (without declared models), for messages. */
export const MODEL_API_URLS = MODEL_SERVERS.map((s) => s.url);

/** The first model server (used when a model id is unknown). */
export const MODEL_API_URL = MODEL_API_URLS[0];

/**
 * Bearer token sent to every model server (`NEURALGTR_API_KEY`), for servers started with
 * `llama-server --api-key` (the hosted GPU, docs/hosting.md). Servers without a key ignore it.
 */
export const MODEL_API_KEY = process.env.NEURALGTR_API_KEY?.trim() || undefined;

/** `NEURALGTR_CONTENT_POLICY`: `no-explicit` on a hosting channel that requires it, unset locally. */
export const CONTENT_POLICY = parsePolicy(process.env.NEURALGTR_CONTENT_POLICY);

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

/**
 * Reverse geocoder for Settings -> Location -> Detect (`/api/geo`): a Nominatim server,
 * OpenStreetMap's public one by default (usage policy: at most 1 request per second, an
 * identifying User-Agent, attribution; docs/decisions.md). Set to "off" to disable Detect.
 */
export const GEOCODER_URL = (process.env.NEURALGTR_GEOCODER_URL ?? "https://nominatim.openstreetmap.org").replace(/\/$/, "");
