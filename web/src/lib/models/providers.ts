/**
 * Bring your own model (docs/product/providers.md): connections to external AI providers, shared by the
 * browser and the server. A connection is a provider kind, a base URL and an API key; its models
 * show up in the picker as `ext:<connection id>:<model id>`, next to the GTR models.
 *
 * Keys live in one of two places:
 * - **Account** (signed in): encrypted on the server with the user's own key; the browser only
 *   ever sees a hint (the last four characters).
 * - **This device**: in this browser's storage, sent with each model request in the
 *   `X-NeuralGTR-Providers` header and never stored on the server. Guests use this.
 */

export type ProviderKind =
  | "openai"
  | "anthropic"
  | "deepseek"
  | "gemini"
  | "xai"
  | "mistral"
  | "groq"
  | "cerebras"
  | "together"
  | "fireworks"
  | "openrouter"
  | "huggingface"
  | "nvidia"
  | "deepinfra"
  | "moonshot"
  | "qwen"
  | "zai"
  | "minimax"
  | "cohere"
  | "sambanova"
  | "nebius"
  | "hyperbolic"
  | "novita"
  | "featherless"
  | "chutes"
  | "siliconflow"
  | "venice"
  | "upstage"
  | "ai21"
  | "scaleway"
  | "meta"
  | "vercel"
  | "azure"
  | "bedrock"
  | "litellm"
  | "ollama"
  | "lmstudio"
  | "vllm"
  | "llamacpp"
  | "jan"
  | "custom";

export interface ProviderPreset {
  label: string;
  /** Default API base URL (OpenAI-style ones end in /v1). */
  baseUrl: string;
  /** Where people get a key. */
  keysUrl?: string;
  /** The base URL can be changed (a proxy, a self-hosted server). */
  editableUrl: boolean;
  /** The key may be left empty (a local server without one). */
  keyOptional: boolean;
}

export const PROVIDERS: Record<ProviderKind, ProviderPreset> = {
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", keysUrl: "https://platform.openai.com/api-keys", editableUrl: false, keyOptional: false },
  anthropic: { label: "Anthropic", baseUrl: "https://api.anthropic.com", keysUrl: "https://console.anthropic.com/settings/keys", editableUrl: false, keyOptional: false },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", keysUrl: "https://platform.deepseek.com/api_keys", editableUrl: false, keyOptional: false },
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keysUrl: "https://aistudio.google.com/apikey", editableUrl: false, keyOptional: false },
  xai: { label: "xAI", baseUrl: "https://api.x.ai/v1", keysUrl: "https://console.x.ai", editableUrl: false, keyOptional: false },
  mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keysUrl: "https://console.mistral.ai/api-keys", editableUrl: false, keyOptional: false },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", keysUrl: "https://console.groq.com/keys", editableUrl: false, keyOptional: false },
  cerebras: { label: "Cerebras", baseUrl: "https://api.cerebras.ai/v1", keysUrl: "https://cloud.cerebras.ai", editableUrl: false, keyOptional: false },
  together: { label: "Together AI", baseUrl: "https://api.together.xyz/v1", keysUrl: "https://api.together.ai/settings/api-keys", editableUrl: false, keyOptional: false },
  fireworks: { label: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1", keysUrl: "https://fireworks.ai/account/api-keys", editableUrl: false, keyOptional: false },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", keysUrl: "https://openrouter.ai/keys", editableUrl: false, keyOptional: false },
  // More hosts of open models, each checked to answer its OpenAI-compatible /models and /chat/completions (2026-12-14).
  huggingface: { label: "Hugging Face", baseUrl: "https://router.huggingface.co/v1", keysUrl: "https://huggingface.co/settings/tokens", editableUrl: false, keyOptional: false },
  nvidia: { label: "NVIDIA NIM", baseUrl: "https://integrate.api.nvidia.com/v1", keysUrl: "https://build.nvidia.com/settings/api-keys", editableUrl: false, keyOptional: false },
  deepinfra: { label: "DeepInfra", baseUrl: "https://api.deepinfra.com/v1/openai", keysUrl: "https://deepinfra.com/dash/api_keys", editableUrl: false, keyOptional: false },
  moonshot: { label: "Moonshot AI (Kimi)", baseUrl: "https://api.moonshot.ai/v1", keysUrl: "https://platform.moonshot.ai/console/api-keys", editableUrl: false, keyOptional: false },
  // Alibaba Cloud's international endpoint; in mainland China it is dashscope.aliyuncs.com, so the address can change.
  qwen: { label: "Alibaba Cloud (Qwen)", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", keysUrl: "https://modelstudio.console.alibabacloud.com", editableUrl: true, keyOptional: false },
  zai: { label: "Z.ai (GLM)", baseUrl: "https://api.z.ai/api/paas/v4", keysUrl: "https://z.ai/manage-apikey/apikey-list", editableUrl: false, keyOptional: false },
  minimax: { label: "MiniMax", baseUrl: "https://api.minimax.io/v1", keysUrl: "https://platform.minimax.io", editableUrl: false, keyOptional: false },
  cohere: { label: "Cohere", baseUrl: "https://api.cohere.ai/compatibility/v1", keysUrl: "https://dashboard.cohere.com/api-keys", editableUrl: false, keyOptional: false },
  sambanova: { label: "SambaNova", baseUrl: "https://api.sambanova.ai/v1", keysUrl: "https://cloud.sambanova.ai/apis", editableUrl: false, keyOptional: false },
  nebius: { label: "Nebius Token Factory", baseUrl: "https://api.tokenfactory.nebius.com/v1", keysUrl: "https://tokenfactory.nebius.com", editableUrl: false, keyOptional: false },
  hyperbolic: { label: "Hyperbolic", baseUrl: "https://api.hyperbolic.xyz/v1", keysUrl: "https://app.hyperbolic.ai", editableUrl: false, keyOptional: false },
  novita: { label: "Novita AI", baseUrl: "https://api.novita.ai/openai/v1", keysUrl: "https://novita.ai/settings/key-management", editableUrl: false, keyOptional: false },
  featherless: { label: "Featherless", baseUrl: "https://api.featherless.ai/v1", keysUrl: "https://featherless.ai/account/api-keys", editableUrl: false, keyOptional: false },
  chutes: { label: "Chutes", baseUrl: "https://llm.chutes.ai/v1", keysUrl: "https://chutes.ai", editableUrl: false, keyOptional: false },
  siliconflow: { label: "SiliconFlow", baseUrl: "https://api.siliconflow.com/v1", keysUrl: "https://cloud.siliconflow.com", editableUrl: false, keyOptional: false },
  venice: { label: "Venice", baseUrl: "https://api.venice.ai/api/v1", keysUrl: "https://venice.ai", editableUrl: false, keyOptional: false },
  upstage: { label: "Upstage (Solar)", baseUrl: "https://api.upstage.ai/v1", keysUrl: "https://console.upstage.ai/api-keys", editableUrl: false, keyOptional: false },
  ai21: { label: "AI21 Labs", baseUrl: "https://api.ai21.com/studio/v1", keysUrl: "https://studio.ai21.com", editableUrl: false, keyOptional: false },
  scaleway: { label: "Scaleway", baseUrl: "https://api.scaleway.ai/v1", keysUrl: "https://console.scaleway.com", editableUrl: false, keyOptional: false },
  meta: { label: "Meta Llama API", baseUrl: "https://api.llama.com/compat/v1", keysUrl: "https://llama.developer.meta.com", editableUrl: false, keyOptional: false },
  // Gateways in front of many providers: the address is the user's own (an Azure resource, a Bedrock region, a LiteLLM proxy).
  vercel: { label: "Vercel AI Gateway", baseUrl: "https://ai-gateway.vercel.sh/v1", keysUrl: "https://vercel.com/ai-gateway", editableUrl: false, keyOptional: false },
  azure: { label: "Azure AI Foundry", baseUrl: "", keysUrl: "https://ai.azure.com", editableUrl: true, keyOptional: false },
  // Bedrock's "mantle" endpoint: the OpenAI-compatible one that also lists models (bedrock-runtime's /openai/v1 has no
  // GET /models). A Bedrock API key as the bearer token; the region is in the address, so it can change.
  bedrock: { label: "Amazon Bedrock", baseUrl: "https://bedrock-mantle.us-east-1.api.aws/v1", keysUrl: "https://console.aws.amazon.com/bedrock/", editableUrl: true, keyOptional: false },
  litellm: { label: "LiteLLM", baseUrl: "http://127.0.0.1:4000/v1", editableUrl: true, keyOptional: true },
  ollama: { label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", editableUrl: true, keyOptional: true },
  lmstudio: { label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", editableUrl: true, keyOptional: true },
  vllm: { label: "vLLM", baseUrl: "http://127.0.0.1:8000/v1", editableUrl: true, keyOptional: true },
  llamacpp: { label: "llama.cpp server", baseUrl: "http://127.0.0.1:8080/v1", editableUrl: true, keyOptional: true },
  jan: { label: "Jan", baseUrl: "http://127.0.0.1:1337/v1", editableUrl: true, keyOptional: true },
  custom: { label: "Custom (OpenAI-compatible)", baseUrl: "", editableUrl: true, keyOptional: true },
};

export const PROVIDER_KINDS = Object.keys(PROVIDERS) as ProviderKind[];

/** What every connection has, wherever its key is kept. */
export interface ProviderConnection {
  id: string;
  kind: ProviderKind;
  /** Shown in the picker and in the "this chat goes to" note. */
  label: string;
  baseUrl: string;
  /** Model ids to show; empty shows every chat model the provider lists. */
  models: string[];
  /** The context window of a model this computer runs (lib/models/local-models.ts); other connections leave it out. */
  context?: number;
  /** Whether a model this computer runs reads images: known for sure here, so it wins over the model catalog. */
  vision?: boolean;
}

/** Extra HTTP headers sent with every request to the provider (a gateway's own key, an org id). */
export type ProviderHeaders = Record<string, string>;

/** A connection kept in this browser, key included. */
export interface DeviceConnection extends ProviderConnection {
  key: string;
  headers?: ProviderHeaders;
}

/** A connection kept in the account, as the browser sees it (no key). */
export interface AccountConnection extends ProviderConnection {
  /** The key's last four characters. */
  keyHint: string;
  /** Names of the saved extra headers (their values stay on the server, like the key). */
  headerNames: string[];
  createdAt: number;
}

/**
 * A connection on the server with its key, for one request. `relay`: the account's, in NeuralGTR Desktop, where the
 * key stays on the service and requests go through it (lib/server/providers/relay.ts); its key here is empty.
 */
export interface ResolvedConnection extends ProviderConnection {
  key: string;
  headers: ProviderHeaders;
  where: "account" | "device" | "relay";
  /**
   * Another account's connection this user is a member of (docs/product/sharing.md#shared-models): `id` is the share's,
   * the key the owner's. Every request is counted against the share's daily limit before it goes out.
   */
  share?: { id: string; member: string; perDay: number };
}

/** The model picker's view of a connection. */
export interface ProviderInfo {
  id: string;
  kind: ProviderKind;
  label: string;
}

export const PROVIDERS_HEADER = "x-neuralgtr-providers";
export const MAX_CONNECTIONS = 10;
/** Models on this computer, each a connection of its own, on top of those the user added. */
export const MAX_LOCAL_CONNECTIONS = 20;
const MAX_LISTED = MAX_CONNECTIONS + MAX_LOCAL_CONNECTIONS;
const MAX_MODELS = 50;
const ID = /^[a-z0-9]{6,20}$/;

/** A new connection id. */
export function connectionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

const PREFIX = "ext:";

/** The picker id of `model` on connection `id`. */
export const externalModelId = (id: string, model: string) => `${PREFIX}${id}:${model}`;

/** `ext:<connection>:<model>` -> its parts (the model id may itself contain colons). */
export function parseExternalId(id: string | undefined): { connectionId: string; model: string } | null {
  if (!id?.startsWith(PREFIX)) return null;
  const rest = id.slice(PREFIX.length);
  const i = rest.indexOf(":");
  if (i <= 0 || i === rest.length - 1) return null;
  return { connectionId: rest.slice(0, i), model: rest.slice(i + 1) };
}

export const isExternalModel = (id: string | undefined) => parseExternalId(id) !== null;

/** The model's own name, without the connection part (for display). */
export const modelName = (id: string) => parseExternalId(id)?.model ?? id;

export class ConnectionError extends Error {}

/**
 * Checks and normalizes a connection someone typed (or sent in the header). Throws
 * ConnectionError with a message for people. Only the shape of the URL is checked here; the
 * server checks where it points before each request (lib/server/providers/endpoint.ts).
 */
/** Headers we set ourselves or that would change how the request travels. */
const RESERVED_HEADERS = new Set(["host", "content-length", "content-type", "connection", "transfer-encoding", "cookie", "accept-encoding", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization"]);
const MAX_HEADERS = 10;

/** Checks extra headers: token names, no reserved ones, printable values. Throws ConnectionError. */
export function normalizeHeaders(input: unknown): ProviderHeaders {
  if (input === undefined || input === null || input === "") return {};
  let entries: [string, unknown][];
  if (typeof input === "string") {
    // "Name: value" per line, the way people paste them.
    entries = input
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const i = l.indexOf(":");
        if (i <= 0) throw new ConnectionError(`Write each header as "Name: value" ("${l.slice(0, 40)}").`);
        return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      });
  } else if (typeof input === "object" && !Array.isArray(input)) entries = Object.entries(input as Record<string, unknown>);
  else throw new ConnectionError("Headers must be name: value pairs.");
  if (entries.length > MAX_HEADERS) throw new ConnectionError(`Up to ${MAX_HEADERS} extra headers.`);
  const out: ProviderHeaders = {};
  for (const [name, value] of entries) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name)) throw new ConnectionError(`"${name.slice(0, 40)}" isn't a valid header name.`);
    if (RESERVED_HEADERS.has(name.toLowerCase())) throw new ConnectionError(`The ${name} header is set by NeuralGTR itself.`);
    if (typeof value !== "string" || value.length > 1000 || /[\r\n\0]/.test(value)) throw new ConnectionError(`The value of ${name} isn't valid.`);
    out[name] = value;
  }
  return out;
}

export function normalizeConnection(
  input: unknown,
  opts: { requireKey?: boolean } = {},
): ProviderConnection & { key: string; headers: ProviderHeaders } {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const kind = o.kind as ProviderKind;
  if (!PROVIDER_KINDS.includes(kind)) throw new ConnectionError("Pick a provider.");
  const preset = PROVIDERS[kind];
  const id = typeof o.id === "string" && ID.test(o.id) ? o.id : connectionId();
  const label = (typeof o.label === "string" ? o.label : "").replace(/\s+/g, " ").trim().slice(0, 40) || preset.label;
  let baseUrl = preset.editableUrl && typeof o.baseUrl === "string" ? o.baseUrl.trim() : preset.baseUrl;
  baseUrl = baseUrl.replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(baseUrl)) throw new ConnectionError("Enter the server's address, starting with https:// (for example https://example.com/v1).");
  try {
    const url = new URL(baseUrl);
    if (url.username || url.password) throw new ConnectionError("Put the key in the key field, not in the address.");
    if (url.search || url.hash) throw new ConnectionError("The address can't have ? or # in it.");
  } catch (e) {
    if (e instanceof ConnectionError) throw e;
    throw new ConnectionError("That address isn't valid.");
  }
  const key = typeof o.key === "string" ? o.key.trim() : "";
  if (key.length > 400 || /\s/.test(key)) throw new ConnectionError("That key doesn't look right.");
  if (!key && (opts.requireKey ?? !preset.keyOptional)) throw new ConnectionError(`Paste your ${preset.label} API key.`);
  const models = (Array.isArray(o.models) ? o.models : typeof o.models === "string" ? o.models.split(/[,\n]/) : [])
    .map((m) => (typeof m === "string" ? m.trim() : ""))
    .filter((m) => m && m.length <= 200)
    .slice(0, MAX_MODELS);
  const headers = normalizeHeaders(o.headers);
  const context = typeof o.context === "number" && Number.isInteger(o.context) && o.context > 0 && o.context <= 10_000_000 ? o.context : undefined;
  return { id, kind, label, baseUrl, models: [...new Set(models)], ...(context ? { context } : {}), ...(typeof o.vision === "boolean" ? { vision: o.vision } : {}), key, headers };
}

/** Device connections as the request header (base64url JSON; keys included). */
export function encodeDeviceConnections(list: DeviceConnection[]): string {
  const json = JSON.stringify(list.slice(0, MAX_LISTED));
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The header back to connections; anything malformed is dropped. */
export function decodeDeviceConnections(header: string | null): DeviceConnection[] {
  if (!header || header.length > 32_000) return [];
  try {
    const bin = atob(header.replace(/-/g, "+").replace(/_/g, "/"));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const list = JSON.parse(json) as unknown;
    if (!Array.isArray(list)) return [];
    const out: DeviceConnection[] = [];
    for (const item of list.slice(0, MAX_LISTED)) {
      try {
        out.push(normalizeConnection(item, { requireKey: false }));
      } catch {
        // A bad entry is skipped; the others still work.
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** The key's last four characters, for showing which key is saved. */
export const keyHint = (key: string) => (key.length > 8 ? key.slice(-4) : "");
