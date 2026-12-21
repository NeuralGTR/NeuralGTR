/**
 * `ngtr --standalone` (docs/product/code.md#without-a-neuralgtr-server): no NeuralGTR server. The app's own paths
 * the agent host calls (`/api/models`, `/api/chat`, `/api/tools`) are answered in this process, with the web app's
 * provider code (lib/server/providers: OpenAI-compatible providers and Anthropic) and the keys from the environment
 * (env-keys.ts). That is what lets it run in CI with the user's own key. Anything else a server would answer says
 * plainly that it needs one.
 */

import { lookup } from "node:dns/promises";

import { externalModelId, parseExternalId, type ResolvedConnection } from "@/lib/models/providers";
import { SEARCH_BACKEND_KINDS, searchBackendLabel, type SearchBackend } from "@/lib/search/backends";
import { htmlToText } from "@/lib/search/html";
import { checkUrl, isPublicIp } from "@/lib/search/url-guard";
import { providerChat, providerModels } from "@/lib/server/providers";
import type { ChatBody } from "@/lib/server/providers/shared";
import { backendSearch } from "@/lib/server/search-backends";
import { SEARCH_ENV } from "./env-keys.js";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.standalone", ngtrLocale);

const json = (body: unknown, status = 200) => Response.json(body, { status });
const PAGE_CHARS = 1_000_000;

export interface Standalone {
  /** Answers one request to an app path ("/api/chat"); the same signature as fetch. */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  connections: ResolvedConnection[];
}

export function standalone(connections: ResolvedConnection[], search: SearchBackend | null): Standalone {
  // The provider address is the user's own choice on their own machine (Ollama, LM Studio): local ones are fine here,
  // as for a self-hosted server (lib/server/providers/endpoint.ts).
  process.env.NEURALGTR_LOCAL_PROVIDERS = "1";

  const models = async (signal: AbortSignal) => {
    const lists = await Promise.all(
      connections.map(async (conn) => {
        try {
          const listed = await providerModels(conn, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
          return listed.map((m) => ({ ...m, id: externalModelId(conn.id, m.id), provider: { id: conn.id, kind: conn.kind, label: conn.label } }));
        } catch {
          return [];
        }
      }),
    );
    return lists.flat();
  };

  const chat = async (body: ChatBody & Record<string, unknown>, signal: AbortSignal) => {
    // The app's own fields (search, links, background replies) mean nothing to a provider.
    const rest = { ...body };
    for (const k of ["web_search", "read_links", "reply_id"]) delete rest[k];
    const parsed = parseExternalId(rest.model);
    const conn = parsed ? connections.find((c) => c.id === parsed.connectionId) : undefined;
    if (!parsed || !conn) return json({ error: say("noProviderKeyForIn", { model: rest.model ?? "none" }) }, 404);
    return providerChat(conn, parsed.model, rest, signal);
  };

  const tool = async (body: { tool?: unknown; args?: Record<string, unknown> }, signal: AbortSignal) => {
    const args = body.args ?? {};
    try {
      if (body.tool === "web_search") {
        if (!search) return json({ output: `Not run: web search without a NeuralGTR server needs a search engine: your own SearXNG (NGTR_SEARCH=searxng:<address>) or a search key (NGTR_SEARCH=<kind>:<key> with ${SEARCH_BACKEND_KINDS.join(", ")}, or ${Object.values(SEARCH_ENV).join(", ")}).`, failed: true });
        const q = String(args.query ?? "").trim().slice(0, 300);
        if (!q) throw new Error("query is empty.");
        const hits = (await backendSearch(search, q, signal)).filter((h) => h.url && checkUrl(h.url)).slice(0, 8);
        if (!hits.length) return json({ output: `No results for "${q}" (${searchBackendLabel(search)}).` });
        return json({ output: hits.map((h, i) => `[${i + 1}] ${(h.title || h.url || "").trim()}\n${h.url}${h.publishedDate ? ` (${h.publishedDate.slice(0, 10)})` : ""}\n${(h.content ?? "").trim().slice(0, 400)}`).join("\n\n") });
      }
      if (body.tool === "fetch_url") return json({ output: await readPage(String(args.url ?? ""), signal) });
      return json({ error: "Unknown tool." }, 400);
    } catch (e) {
      return json({ output: `Error: ${e instanceof Error ? e.message : String(e)}`, failed: true });
    }
  };

  return {
    connections,
    fetch: async (path, init = {}) => {
      const signal = init.signal ?? new AbortController().signal;
      const route = path.split("?")[0];
      const body = () => JSON.parse(typeof init.body === "string" ? init.body : "{}") as Record<string, unknown>;
      if (route === "/api/models") return json({ data: await models(signal) });
      if (route === "/api/chat" && init.method === "POST") return chat(body() as ChatBody, signal);
      if (route === "/api/tools" && init.method === "POST") return tool(body(), signal);
      return json({ error: say("needsANeuralgtrServerNgtr", { route }) }, 404);
    },
  };
}

/**
 * `fetch_url` without a server: a public http(s) page as text, checked like the server checks one (public addresses
 * only, no redirects followed without checking the next address).
 */
async function readPage(raw: string, signal: AbortSignal): Promise<string> {
  let url = checkUrl(raw);
  for (let hop = 0; url && hop < 5; hop++) {
    const addrs = await lookup(url.hostname, { all: true }).catch(() => []);
    if (!addrs.length || !addrs.every((a) => isPublicIp(a.address))) throw new Error("Only public http(s) addresses can be read.");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), headers: { Accept: "text/html,text/plain;q=0.9,*/*;q=0.5" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      url = checkUrl(new URL(res.headers.get("location")!, url).toString());
      continue;
    }
    if (!res.ok) throw new Error(`${url.host} answered ${res.status}.`);
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/|json|xml/.test(type)) throw new Error(`Couldn't read ${raw}: it isn't a text or HTML page (${type || "no type"}).`);
    const text = await res.text();
    const page = /html/.test(type) ? htmlToText(text) : { title: "", text };
    const body = page.text.replace(/\n{3,}/g, "\n\n").trim();
    return `${page.title ? `Title: ${page.title}\n` : ""}URL: ${url}\n\n${body.length > PAGE_CHARS ? `${body.slice(0, PAGE_CHARS)}\n[page cut]` : body}`;
  }
  throw new Error("Only public http(s) addresses can be read.");
}
