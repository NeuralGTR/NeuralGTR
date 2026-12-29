import "server-only";

import { parsePolicy } from "@/lib/content-policy";
import { parseServers } from "@/lib/models/model-servers";

/**
 * Model servers, comma-separated, in order of preference (`NEURALGTR_API_URLS`):
 * `neuralgtr serve` on :8000, a GGUF export via `scripts/serve/gguf.sh` on :8090 and a
 * third-party open model on :8092 by default. The model picker lists the models of every
 * reachable server; each request goes to the first server of its model and falls back to
 * the next one that serves the same id. `url#model-id` declares a server's model so it is
 * not asked (a scale-to-zero GPU stays asleep until a chat needs it; docs/operations/hosting.md).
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

/**
 * `NEURALGTR_HOSTED_SERVICE=1`: the model server is a NeuralGTR service's hosted models, reached through NeuralGTR
 * Desktop's main process (set by the app, docs/product/desktop.md#hosted-models). Messages then name the hosted models,
 * not a loopback address.
 */
export const HOSTED_SERVICE = process.env.NEURALGTR_HOSTED_SERVICE === "1";

/** Why no model answered, in words for the user. */
export const UNREACHABLE_TEXT = HOSTED_SERVICE
  ? "NeuralGTR's hosted models can't be reached. Check your internet connection; models on this computer and your own keys still work."
  : `Model server unreachable at ${MODEL_API_URLS.join(", ")}. Start it with \`uv run neuralgtr serve\` or \`scripts/serve/gguf.sh\`.`;

/** The first model server (used when a model id is unknown). */
export const MODEL_API_URL = MODEL_API_URLS[0];

/**
 * Bearer token sent to every model server (`NEURALGTR_API_KEY`), for servers started with
 * `llama-server --api-key` (the hosted GPU, docs/operations/hosting.md). Servers without a key ignore it.
 */
export const MODEL_API_KEY = process.env.NEURALGTR_API_KEY?.trim() || undefined;

/**
 * `NEURALGTR_CHAT_CONTEXT`: the most tokens a chat sends one of our hosted models (default 65536; 0 = the model's
 * whole window). Code keeps the whole window. A chat rarely needs more, and every token of it is read again on a
 * cache miss and holds GPU memory other chats could use (docs/operations/hosting.md#context-windows).
 */
export const CHAT_CONTEXT = (() => {
  const n = Number(process.env.NEURALGTR_CHAT_CONTEXT ?? 65536);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 65536;
})();

/** `NEURALGTR_CONTENT_POLICY`: `no-explicit` on a hosting channel that requires it, unset locally. */
export const CONTENT_POLICY = parsePolicy(process.env.NEURALGTR_CONTENT_POLICY);

/** SearXNG instance the web search layer queries (`deploy/searxng/docker-compose.yml`). */
export const SEARXNG_URL = (process.env.NEURALGTR_SEARXNG_URL ?? "http://127.0.0.1:8888").replace(/\/$/, "");

/**
 * Characters of page excerpts given to the model per search, on top of each source's search
 * snippet. Kept short: gtr-1-9b-ft-chat (v6) copies facts from short sources but loses them in
 * long, noisy ones (asked India's GDP in Nov 2026 with 4,000 characters it answered "$1.79T,
 * Q3 2024"; with snippets alone, the sources' $3.92T). It also reads faster: about 170 tokens/s
 * on a laptop, so every 1,000 characters delay the first word by about 1.5 s.
 */
export const SEARCH_CHARS = Number(process.env.NEURALGTR_SEARCH_CHARS) || 1500;

/** How many result pages are fetched and read per search. */
export const SEARCH_PAGES = Number(process.env.NEURALGTR_SEARCH_PAGES) || 5;

/** Local whisper.cpp server for voice input (`scripts/serve/whisper.sh`); the browser's recognizer is the fallback. */
export const WHISPER_URL = (process.env.NEURALGTR_WHISPER_URL ?? "http://127.0.0.1:8178").replace(/\/$/, "");

/** Embedding server for document search (`scripts/serve/embed.sh`); keyword search is the fallback. */
export const EMBED_URL = (process.env.NEURALGTR_EMBED_URL ?? "http://127.0.0.1:8091").replace(/\/$/, "");

/**
 * Reverse geocoder for Settings -> Location -> Detect (`/api/geo`): a Nominatim server,
 * OpenStreetMap's public one by default (usage policy: at most 1 request per second, an
 * identifying User-Agent, attribution; docs/project/decisions.md). Set to "off" to disable Detect.
 */
export const GEOCODER_URL = (process.env.NEURALGTR_GEOCODER_URL ?? "https://nominatim.openstreetmap.org").replace(/\/$/, "");

/**
 * The model catalog's source (`NEURALGTR_MODEL_CATALOG_URL`, docs/product/providers.md#model-catalog): models.dev's open
 * database of context windows, prices and capabilities. `off` turns it off (external models then show only what their
 * provider lists).
 */
export const MODEL_CATALOG_URL = (() => {
  const v = (process.env.NEURALGTR_MODEL_CATALOG_URL ?? "https://models.dev/api.json").trim();
  return v === "off" ? "" : v;
})();
