import "server-only";

import { lookupModel } from "@/lib/models/catalog";
import { externalModelId, parseExternalId, type ProviderInfo, type ResolvedConnection } from "@/lib/models/providers";
import { modelCatalog } from "@/lib/server/catalog";

import { anthropicChat, anthropicModels } from "./anthropic";
import { connectionsUnread, currentConnections } from "./context";
import { EndpointError } from "./endpoint";
import { openaiChat, openaiModels } from "./openai";
import { relayFetch, relayJson } from "./relay";
import { claimSharedRequest } from "../sharing/model-shares";
import { takesVideo, type ChatBody, type ListedModel } from "./shared";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * External models (docs/product/providers.md): ids `ext:<connection>:<model>` are routed to the user's own
 * provider connection of this request instead of our model servers.
 */

export interface ExternalModel extends ListedModel {
  provider: ProviderInfo;
}

/** The connection serving an external model id, or null when it isn't connected (any more). */
export function resolveExternal(model: string | undefined): { conn: ResolvedConnection; model: string } | null {
  const parsed = model ? parseExternalId(model) : null;
  if (!parsed) return null;
  const conn = currentConnections().find((c) => c.id === parsed.connectionId);
  return conn ? { conn, model: parsed.model } : null;
}

export const notConnected = () =>
  connectionsUnread()
    ? Response.json({ error: errorText("providers.accountUnread") }, { status: 502 })
    : Response.json({ error: errorText("providers.modelGone") }, { status: 404 });

export async function providerChat(conn: ResolvedConnection, model: string, body: ChatBody, signal: AbortSignal): Promise<Response> {
  // Someone else's connection (docs/product/sharing.md#shared-models): only the models they share, none of the raw
  // provider options (which could name another model), and only within today's requests. Every model call of a member
  // comes through here, from the web app and from NeuralGTR Desktop's relay alike.
  if (conn.share) {
    if (!conn.models.includes(model)) return Response.json({ error: errorText("modelShares.notListed") }, { status: 404 });
    const claim = await claimSharedRequest(conn.share);
    if (!claim.ok) return Response.json({ error: claim.error }, { status: 429 });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { provider_options, ...rest } = body;
    body = rest as ChatBody;
  }
  try {
    if (conn.where === "relay") return await relayFetch({ op: "chat", id: conn.id, model, body }, signal);
    return conn.kind === "anthropic" ? await anthropicChat(conn, model, body, signal) : await openaiChat(conn, model, body, signal);
  } catch (e) {
    if (e instanceof EndpointError) return Response.json({ error: `${conn.label}: ${e.message}` }, { status: 400 });
    if (signal.aborted) throw e;
    return Response.json({ error: errorText("providers.unreachable", { provider: conn.label, error: e instanceof Error ? e.message : String(e) }) }, { status: 502 });
  }
}

/** Model listings per connection, cached a few minutes (keyed without the API key itself). */
const cache = new Map<string, { at: number; models: ListedModel[] }>();
const TTL = 5 * 60_000;

const cacheKey = (c: ResolvedConnection) => `${c.kind}|${c.baseUrl}|${c.id}|${c.key.slice(-6)}`;

/**
 * A provider's listing with what the model catalog knows (docs/product/providers.md#model-catalog): the window the
 * provider reports wins, the catalog fills it in when it doesn't; vision comes from the catalog when it lists the
 * model (provider listings rarely say), and prices, the reply limit and "can't call tools" only from it.
 */
async function withCatalog(conn: ResolvedConnection, models: ListedModel[]): Promise<ListedModel[]> {
  const catalog = await modelCatalog();
  if (!catalog) return models;
  return models.map((m) => {
    const e = lookupModel(catalog, conn.kind, m.id);
    if (!e) return m;
    const context = m.context_length ?? e.context;
    return {
      ...m,
      ...(context ? { context_length: context } : {}),
      vision: e.vision ?? m.vision,
      ...(takesVideo(conn.kind) && (e.video ?? m.video) ? { video: true } : {}),
      ...(e.output ? { max_output: e.output } : {}),
      ...(e.pricing ? { pricing: e.pricing } : {}),
      ...(e.tools === false ? { tools: false as const } : {}),
    };
  });
}

export async function providerModels(conn: ResolvedConnection, signal: AbortSignal): Promise<ListedModel[]> {
  // The service lists them with its catalog; an empty `models` (Test connection) asks for the provider's own list.
  if (conn.where === "relay") return (await relayJson<{ models: ListedModel[] }>({ op: "models", id: conn.id, all: !conn.models.length }, signal)).models;
  // Models the user listed for the connection win: some endpoints have no /models, or too many.
  if (conn.models.length) {
    const listed = await withCatalog(conn, conn.models.map((id) => ({ id, vision: conn.kind === "anthropic", ...(conn.context ? { context_length: conn.context } : {}) })));
    // A local model reads images only with its image encoder loaded, whatever the catalog says of its family.
    return conn.vision === undefined ? listed : listed.map((m) => ({ ...m, vision: conn.vision! }));
  }
  const key = cacheKey(conn);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.models;
  const models = await withCatalog(conn, conn.kind === "anthropic" ? await anthropicModels(conn, signal) : await openaiModels(conn, signal));
  cache.set(key, { at: Date.now(), models });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return models;
}

/** The models of every connection of this request; connections that fail are named in `down`. */
export async function externalModels(): Promise<{ models: ExternalModel[]; down: string[] }> {
  const conns = currentConnections();
  const results = await Promise.all(
    conns.map(async (conn) => {
      try {
        const listed = await providerModels(conn, AbortSignal.timeout(8000));
        return listed.map((m) => ({ ...m, id: externalModelId(conn.id, m.id), provider: { id: conn.id, kind: conn.kind, label: conn.label } }));
      } catch {
        return null;
      }
    }),
  );
  return {
    models: results.flatMap((r) => r ?? []),
    down: conns.filter((_, i) => !results[i]).map((c) => c.label),
  };
}

/** Context window of an external model, when its listing reports one. */
export async function externalContext(model: string): Promise<number | undefined> {
  const ext = resolveExternal(model);
  if (!ext) return undefined;
  try {
    return (await providerModels(ext.conn, AbortSignal.timeout(8000))).find((m) => m.id === ext.model)?.context_length;
  } catch {
    return undefined;
  }
}
