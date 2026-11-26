/**
 * Web tools the model calls itself (docs/product/web.md#tools), in chats and in NeuralGTR Code: `web_search`
 * and `fetch_url`. They run on our server (api/tools: SearXNG and the SSRF-guarded page reader), so they work
 * the same for GTR, the user's own providers and local models. In a chat's Auto search mode they are how the
 * model searches (api/chat only searches before the reply for Always, Research and models without tools;
 * docs/product/search.md).
 */

import { searchHeaders } from "@/lib/search/device-search";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

export const WEB_TOOL_NAMES = ["web_search", "fetch_url"] as const;
export type WebToolName = (typeof WEB_TOOL_NAMES)[number];
export const isWebTool = (name: string): name is WebToolName => (WEB_TOOL_NAMES as readonly string[]).includes(name);

export const WEB_TOOLS = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the web. Returns numbered results with title, URL, date and snippet. Use it for current facts, docs, prices, news or anything you're unsure of; then read a result with fetch_url when the snippet isn't enough. Cite the pages you used.",
      parameters: obj({ query: str("The search query, a few keywords") }, ["query"]),
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description: "Read a public web page (http or https) as text: docs, an article, a README, an API reference.",
      parameters: obj({ url: str("The full URL, e.g. https://example.com/page") }, ["url"]),
    },
  },
] as const;

/** Runs one web tool on our server. Errors come back as the tool's text, so the model can try again. */
export async function runWebTool(name: WebToolName, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ output: string; ok: boolean }> {
  try {
    const res = await fetch("/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...searchHeaders() },
      body: JSON.stringify({ tool: name, args }),
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as { output?: string; error?: string; failed?: boolean };
    if (!res.ok) return { output: `Error: ${data.error ?? `the tool failed (${res.status})`}`, ok: false };
    return { output: data.output ?? "(no output)", ok: !data.failed };
  } catch (e) {
    if (signal?.aborted) return { output: "Stopped.", ok: false };
    return { output: `Error: ${e instanceof Error ? e.message : String(e)}`, ok: false };
  }
}

export function describeWebCall(name: string, args: Record<string, unknown>, running = false): string {
  if (name === "web_search") return `${running ? "Searching" : "Searched"} the web: ${String(args.query ?? "")}`;
  return `${running ? "Reading" : "Read"} ${String(args.url ?? "")}`;
}

export const WEB_TOOLS_PROMPT =
  // "Current or exact information" read as "anything": gpt-oss searched for quizzes, comparisons and tips (probed 2026-11-26).
  "You can search the web with web_search and read a page with fetch_url. Use them when the answer depends on recent or changing facts (news, prices, schedules, latest versions) or on a specific fact you aren't sure of, and cite the pages you used. Answer from what you know for explanations, comparisons, advice, quizzes, code and math.";
