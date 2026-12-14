/**
 * Keys `ngtr` takes from its environment (docs/product/desktop.md#without-a-neuralgtr-server): the user's own model
 * providers (for `--standalone`, or sent to the server with `--env-keys` the way the web app sends a key kept in the
 * browser) and a web search backend. Nothing here is written to disk or logged.
 */

import { encodeDeviceConnections, PROVIDERS, PROVIDERS_HEADER, type ProviderKind, type ResolvedConnection } from "@/lib/models/providers";
import { encodeSearchBackend, normalizeSearchBackend, SEARCH_BACKEND_KINDS, SEARCH_HEADER, type SearchBackend, type SearchBackendKind } from "@/lib/search/backends";

type Env = Record<string, string | undefined>;

/** The variable each provider's key is read from, the names their own SDKs and CLIs use. First listed, first offered. */
export const PROVIDER_ENV: [ProviderKind, string][] = [
  ["anthropic", "ANTHROPIC_API_KEY"],
  ["openai", "OPENAI_API_KEY"],
  ["openrouter", "OPENROUTER_API_KEY"],
  ["gemini", "GEMINI_API_KEY"],
  ["deepseek", "DEEPSEEK_API_KEY"],
  ["xai", "XAI_API_KEY"],
  ["mistral", "MISTRAL_API_KEY"],
  ["groq", "GROQ_API_KEY"],
  ["cerebras", "CEREBRAS_API_KEY"],
  ["together", "TOGETHER_API_KEY"],
  ["fireworks", "FIREWORKS_API_KEY"],
  ["huggingface", "HF_TOKEN"],
  ["nvidia", "NVIDIA_API_KEY"],
  ["deepinfra", "DEEPINFRA_API_KEY"],
  ["moonshot", "MOONSHOT_API_KEY"],
  ["qwen", "DASHSCOPE_API_KEY"],
  ["zai", "ZAI_API_KEY"],
  ["minimax", "MINIMAX_API_KEY"],
  ["cohere", "COHERE_API_KEY"],
  ["sambanova", "SAMBANOVA_API_KEY"],
  ["nebius", "NEBIUS_API_KEY"],
  ["hyperbolic", "HYPERBOLIC_API_KEY"],
  ["novita", "NOVITA_API_KEY"],
  ["featherless", "FEATHERLESS_API_KEY"],
  ["chutes", "CHUTES_API_KEY"],
  ["siliconflow", "SILICONFLOW_API_KEY"],
  ["venice", "VENICE_API_KEY"],
  ["upstage", "UPSTAGE_API_KEY"],
  ["ai21", "AI21_API_KEY"],
  ["scaleway", "SCW_SECRET_KEY"],
  ["meta", "LLAMA_API_KEY"],
  ["vercel", "AI_GATEWAY_API_KEY"],
];

/** Search backends' variables; `NGTR_SEARCH=<kind>:<key>` (or `searxng:<address>`) wins over them. */
export const SEARCH_ENV: Record<SearchBackendKind, string> = {
  exa: "EXA_API_KEY",
  tavily: "TAVILY_API_KEY",
  firecrawl: "FIRECRAWL_API_KEY",
  parallel: "PARALLEL_API_KEY",
  brave: "BRAVE_API_KEY",
  serper: "SERPER_API_KEY",
  jina: "JINA_API_KEY",
  linkup: "LINKUP_API_KEY",
  perplexity: "PERPLEXITY_API_KEY",
  kagi: "KAGI_API_KEY",
};

const looksLikeKey = (v: string | undefined): v is string => !!v && v.trim().length >= 8 && v.trim().length <= 400 && !/\s/.test(v.trim());

/**
 * The provider connections the environment has a key for, as the server would resolve them. An OpenAI-compatible
 * server of your own comes from `NGTR_BASE_URL` (+ `NGTR_API_KEY` when it needs one). `NGTR_PROVIDER=<kind>` keeps only
 * that one, for a CI job whose environment has several keys.
 */
export function envConnections(env: Env): ResolvedConnection[] {
  const out: ResolvedConnection[] = [];
  const only = env.NGTR_PROVIDER?.trim().toLowerCase();
  for (const [kind, name] of PROVIDER_ENV) {
    const key = env[name];
    if (!looksLikeKey(key)) continue;
    out.push({ id: `env${kind}`.slice(0, 20), kind, label: PROVIDERS[kind].label, baseUrl: PROVIDERS[kind].baseUrl, models: [], key: key.trim(), headers: {}, where: "device" });
  }
  const base = env.NGTR_BASE_URL?.trim().replace(/\/+$/, "");
  if (base && /^https?:\/\/[^/\s]+/i.test(base)) {
    const key = env.NGTR_API_KEY?.trim() ?? "";
    out.push({ id: "envcustom", kind: "custom", label: "NGTR_BASE_URL", baseUrl: base, models: env.NGTR_MODELS ? env.NGTR_MODELS.split(",").map((m) => m.trim()).filter(Boolean) : [], key: /\s/.test(key) ? "" : key, headers: {}, where: "device" });
  }
  return only ? out.filter((c) => c.kind === only) : out;
}

/** The search backend the environment names, or null (then SearXNG, or no web search with --standalone). */
export function envSearchBackend(env: Env): SearchBackend | null {
  const named = env.NGTR_SEARCH?.trim();
  if (named) {
    const i = named.indexOf(":");
    // `searxng:<address>` names your own SearXNG; the address keeps its own colons.
    const kind = named.slice(0, i).toLowerCase();
    const rest = named.slice(i + 1);
    return i > 0 ? normalizeSearchBackend(kind === "searxng" ? { kind, url: rest } : { kind, key: rest }) : null;
  }
  for (const kind of SEARCH_BACKEND_KINDS) {
    const key = env[SEARCH_ENV[kind]];
    if (looksLikeKey(key)) return { kind, key: key.trim() };
  }
  return null;
}

/** The headers that carry environment keys to a NeuralGTR server, as the web app sends keys kept in the browser. */
export function envHeaders(conns: ResolvedConnection[], search: SearchBackend | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (conns.length) out[PROVIDERS_HEADER] = encodeDeviceConnections(conns.map(({ id, kind, label, baseUrl, models, key, headers }) => ({ id, kind, label, baseUrl, models, key, headers })));
  if (search) out[SEARCH_HEADER] = encodeSearchBackend(search);
  return out;
}

/** Which variables were found, for `ngtr debug config` and the start line: names only, never a key. */
export function envKeyNames(env: Env): string[] {
  const names = PROVIDER_ENV.filter(([, n]) => looksLikeKey(env[n])).map(([, n]) => n);
  if (env.NGTR_BASE_URL) names.push("NGTR_BASE_URL");
  if (env.NGTR_SEARCH) names.push("NGTR_SEARCH");
  else names.push(...Object.values(SEARCH_ENV).filter((n) => looksLikeKey(env[n])));
  return names;
}
