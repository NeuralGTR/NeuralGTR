import "server-only";

import { MODEL_API_URL, MODEL_API_URLS } from "./config";

interface UpstreamModel {
  id: string;
  context_length?: number;
  meta?: { n_ctx?: number; n_ctx_train?: number };
  architecture?: { input_modalities?: string[] };
}

export interface ServedModel {
  id: string;
  context_length?: number;
  vision: boolean;
}

/** Which server serves each model id, and its context (refreshed by every `listModels`). */
const routes = new Map<string, string>();
const contexts = new Map<string, number>();

/**
 * The models of every reachable model server, normalized: `neuralgtr serve` reports
 * `context_length`, llama.cpp reports `meta.n_ctx` and `architecture.input_modalities`.
 * The first server wins when two serve the same id.
 */
export async function listModels(): Promise<{ models: ServedModel[]; down: string[] }> {
  const results = await Promise.all(
    MODEL_API_URLS.map(async (url) => {
      try {
        const res = await fetch(`${url}/v1/models`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(String(res.status));
        return { url, data: ((await res.json()) as { data?: UpstreamModel[] }).data ?? [] };
      } catch {
        return { url, data: null };
      }
    }),
  );
  const models: ServedModel[] = [];
  routes.clear();
  contexts.clear();
  for (const { url, data } of results) {
    for (const m of data ?? []) {
      if (routes.has(m.id)) continue;
      routes.set(m.id, url);
      const context_length = m.context_length ?? m.meta?.n_ctx ?? m.meta?.n_ctx_train;
      if (context_length) contexts.set(m.id, context_length);
      models.push({
        id: m.id,
        context_length,
        vision: m.architecture?.input_modalities?.includes("image") ?? false,
      });
    }
  }
  return { models, down: results.filter((r) => !r.data).map((r) => r.url) };
}

/** Base URL of the server that serves `model`. */
export async function modelServer(model: string | undefined): Promise<string> {
  if (!model) return MODEL_API_URL;
  if (!routes.has(model)) await listModels();
  return routes.get(model) ?? MODEL_API_URL;
}

/** The context window of `model` in tokens, if its server reports one. */
export async function modelContext(model: string): Promise<number | undefined> {
  if (!routes.has(model)) await listModels();
  return contexts.get(model);
}

/** POST /v1/chat/completions on the server of `body.model`. */
export async function chatCompletions(body: { model?: string; [key: string]: unknown }, signal: AbortSignal): Promise<Response> {
  return fetch(`${await modelServer(body.model)}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

/** One short, non-streamed model call; returns the reply text ("" on an empty reply). */
export async function askModel(
  model: string,
  prompt: string,
  signal: AbortSignal,
  opts: { maxTokens?: number; temperature?: number } = {},
): Promise<string> {
  const res = await chatCompletions(
    {
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: opts.temperature ?? 0,
      max_tokens: opts.maxTokens ?? 80,
      stream: false,
    },
    signal,
  );
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return json.choices?.[0]?.message?.content ?? "";
}
