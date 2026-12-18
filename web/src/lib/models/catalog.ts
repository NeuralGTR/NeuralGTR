/**
 * The model catalog (docs/product/providers.md#model-catalog): context windows, output limits, prices and
 * capabilities of providers' models, from the open models.dev database, so the picker, the context meter, chat
 * summaries and Code's compaction know each external model's real window, and usage can be priced, without
 * hand-written tables. Pure, so it is tested; lib/server/catalog.ts fetches and caches it.
 */

import type { ProviderKind } from "@/lib/models/providers";
import { translator } from "@/lib/i18n/core";

/** US dollars per million tokens, as the provider lists them. */
export interface ModelPricing {
  input: number;
  output: number;
  cache_read?: number;
  cache_write?: number;
}

export interface CatalogEntry {
  name: string;
  context?: number;
  output?: number;
  vision?: boolean;
  /** The model watches videos (models.dev lists "video" in its input). */
  video?: boolean;
  tools?: boolean;
  reasoning?: boolean;
  pricing?: ModelPricing;
}

/** Per catalog provider, its models by id; `any` holds every model by bare id, for endpoints the catalog doesn't name. */
export interface Catalog {
  providers: Record<string, Record<string, CatalogEntry>>;
  any: Record<string, CatalogEntry>;
}

/** Our provider kinds as models.dev names them; custom endpoints (Ollama, LM Studio, a gateway) have none. */
const CATALOG_PROVIDER: Partial<Record<ProviderKind, string>> = {
  openai: "openai",
  anthropic: "anthropic",
  deepseek: "deepseek",
  gemini: "google",
  xai: "xai",
  mistral: "mistral",
  groq: "groq",
  cerebras: "cerebras",
  together: "togetherai",
  fireworks: "fireworks-ai",
  openrouter: "openrouter",
  huggingface: "huggingface",
  nvidia: "nvidia",
  deepinfra: "deepinfra",
  moonshot: "moonshotai",
  qwen: "alibaba",
  zai: "zai",
  minimax: "minimax",
  cohere: "cohere",
  sambanova: "sambanova",
  nebius: "nebius",
  novita: "novita-ai",
  chutes: "chutes",
  siliconflow: "siliconflow",
  venice: "venice",
  upstage: "upstage",
  scaleway: "scaleway",
  meta: "meta",
  vercel: "vercel",
  azure: "azure",
  bedrock: "amazon-bedrock",
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const MAX_ID = 200;

function entry(raw: unknown): CatalogEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const limit = (m.limit && typeof m.limit === "object" ? m.limit : {}) as Record<string, unknown>;
  const cost = (m.cost && typeof m.cost === "object" ? m.cost : null) as Record<string, unknown> | null;
  const input = (m.modalities as { input?: unknown } | undefined)?.input;
  const e: CatalogEntry = { name: typeof m.name === "string" ? m.name.slice(0, 120) : "" };
  const context = num(limit.context);
  const output = num(limit.output);
  // 0 means "not listed" in the catalog.
  if (context) e.context = context;
  if (output) e.output = output;
  if (Array.isArray(input)) {
    e.vision = input.includes("image");
    e.video = input.includes("video");
  }
  if (typeof m.tool_call === "boolean") e.tools = m.tool_call;
  if (typeof m.reasoning === "boolean") e.reasoning = m.reasoning;
  if (cost && num(cost.input) !== undefined && num(cost.output) !== undefined) {
    e.pricing = { input: num(cost.input)!, output: num(cost.output)! };
    if (num(cost.cache_read) !== undefined) e.pricing.cache_read = num(cost.cache_read);
    if (num(cost.cache_write) !== undefined) e.pricing.cache_write = num(cost.cache_write);
  }
  return e;
}

/**
 * models.dev's api.json -> the catalog: the providers we connect to in full, and every other provider's models by
 * bare id (limits and capabilities only: a price is one provider's, not the model's). Anything malformed is skipped.
 */
export function parseCatalog(json: unknown): Catalog {
  const out: Catalog = { providers: {}, any: {} };
  if (!json || typeof json !== "object") return out;
  const ours = new Set(Object.values(CATALOG_PROVIDER));
  for (const [pid, p] of Object.entries(json as Record<string, unknown>)) {
    const models = (p as { models?: unknown } | null)?.models;
    if (!models || typeof models !== "object") continue;
    for (const [id, raw] of Object.entries(models as Record<string, unknown>)) {
      if (id.length > MAX_ID) continue;
      const e = entry(raw);
      if (!e) continue;
      if (ours.has(pid)) (out.providers[pid] ??= {})[id] = e;
      const bare = id.slice(id.lastIndexOf("/") + 1).toLowerCase();
      if (!out.any[bare]) {
        const rest = { ...e };
        delete rest.pricing;
        out.any[bare] = rest;
      }
    }
  }
  return out;
}

/**
 * The catalog's entry for `model` on a `kind` connection. Gemini's OpenAI-style endpoint names models
 * `models/<id>`; OpenRouter's ids carry the maker (`qwen/qwen3-32b`). A custom endpoint, or a model the provider's
 * list doesn't have, is matched by bare id across the catalog, without a price.
 */
export function lookupModel(catalog: Catalog | null, kind: ProviderKind, model: string): CatalogEntry | null {
  if (!catalog) return null;
  const id = model.replace(/^models\//, "");
  const pid = CATALOG_PROVIDER[kind];
  const own = pid ? catalog.providers[pid] : undefined;
  if (own?.[id]) return own[id];
  // Ollama tags ("qwen3:8b") and dated or quantized variants aren't in the catalog; only a bare-id match counts.
  return catalog.any[id.slice(id.lastIndexOf("/") + 1).toLowerCase()] ?? null;
}

const dollars = (n: number) => `$${n >= 10 ? Math.round(n) : n >= 1 ? +n.toFixed(2) : +n.toPrecision(2)}`;

/** A context window in short: 131072 → "131K", 1048576 → "1M". The same in every app's model list (picker, ngtr). */
export function shortTokens(n: number): string {
  return n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);
}

/** A model's price fact, in every app's model list: "$3 / $15" (in / out per million tokens), "Free" when both are 0. */
export function priceLabel(p: ModelPricing): { label: string; note: string } {
  const t = translator("chat");
  if (!p.input && !p.output) return { label: t("price.free"), note: t("price.freeNote") };
  return {
    label: `${dollars(p.input)} / ${dollars(p.output)}`,
    note: t("price.note", { input: dollars(p.input), output: dollars(p.output) }),
  };
}

