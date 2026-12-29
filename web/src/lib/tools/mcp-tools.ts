/**
 * Your MCP servers in chats (docs/product/code.md#mcp-servers-in-chats), NeuralGTR Desktop only: the servers you
 * added in Settings → Code, offered to any model as standard tools (`mcp__<server>__<tool>`). The desktop's main
 * process starts them, runs each call and asks in a native dialog before any tool the server doesn't mark as only
 * reading (desktop/src/code/host.ts, `chat:mcp-call`), so the page never decides that on its own.
 */

import { isMcpTool, mcpToolsFor, type McpToolInfo } from "@/lib/agent/tools";
import type { McpAppRef } from "@/lib/tools/mcp-apps";
import { desktopCall } from "@/lib/desktop/desktop-bridge";

export { isMcpTool, type McpToolInfo };

interface ServerTools {
  name: string;
  tools: McpToolInfo[];
  error: string | null;
}

/** How long a message waits for the servers to start; past it, it goes without them and they're there next time. */
const START_WAIT_MS = 8000;
/** The tool list is reused for this long (the servers keep running in the desktop app). */
const LIST_TTL_MS = 5 * 60_000;

let cached: { at: number; list: Promise<ServerTools[]> } | null = null;

function serverList(): Promise<ServerTools[]> {
  if (!cached || Date.now() - cached.at > LIST_TTL_MS) {
    const list = desktopCall<{ servers: ServerTools[] }>("chat:mcp-tools").then((r) => r.servers);
    cached = { at: Date.now(), list };
    // A failed start is asked again on the next message, not after the full wait.
    list.catch(() => (cached = null));
  }
  return cached.list;
}

/** After the servers change in Settings → Code: the next message lists them again. */
export function forgetMcpTools(): void {
  cached = null;
}

/**
 * The tools of your servers that started, and a line for each that didn't. Waits a few seconds at most, so a
 * slow or broken server doesn't hold up a message.
 */
export async function loadMcpTools(waitMs = START_WAIT_MS): Promise<{ tools: McpToolInfo[]; errors: string[] }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs)));
  try {
    const servers = await Promise.race([serverList(), late]);
    if (!servers) return { tools: [], errors: ["Your MCP servers are still starting; they'll be offered from the next message."] };
    return {
      tools: servers.flatMap((s) => s.tools),
      errors: servers.filter((s) => s.error).map((s) => `MCP server ${s.name}: ${s.error}`),
    };
  } catch (e) {
    return { tools: [], errors: [`MCP servers: ${e instanceof Error ? e.message : String(e)}`] };
  } finally {
    clearTimeout(timer);
  }
}

/** OpenAI function specs, the same as Code's (the description says which server a tool is from). */
export const mcpToolSpecs = (tools: readonly McpToolInfo[]): unknown[] => mcpToolsFor("ask", tools);

/** The app a chat's call came with, and what it was called with (docs/product/code.md#mcp-apps). */
export type McpAppCall = McpAppRef & { args: Record<string, unknown> };

/** Runs one call in the desktop app (after the user's OK there when it may change something). Errors come back as the tool's text. */
export async function runMcpTool(name: string, args: Record<string, unknown>, callId: string): Promise<{ output: string; ok: boolean; image?: string; app?: McpAppCall }> {
  try {
    const r = await desktopCall<{ output: string; image?: string; app?: McpAppRef }>("chat:mcp-call", { name, args, callId });
    return { output: r.output, ok: true, ...(r.image ? { image: r.image } : {}), ...(r.app ? { app: { ...r.app, args } } : {}) };
  } catch (e) {
    return { output: e instanceof Error ? e.message : String(e), ok: false };
  }
}

/** "Used create_issue (github)". */
export function describeMcpCall(name: string, running = false): string {
  const [, server, tool] = name.split("__");
  return `${running ? "Using" : "Used"} ${tool ?? name} (${server ?? "MCP"})`;
}

/** The system-prompt line: which servers' tools there are, and that changing calls are asked about. */
export function mcpPrompt(tools: readonly McpToolInfo[]): string {
  const servers = [...new Set(tools.map((t) => t.server))];
  if (!servers.length) return "";
  return `The user connected MCP servers (${servers.join(", ")}); their tools are named mcp__<server>__<tool>. Use them when the user's request needs that server. The app asks the user before any call that may change something.`;
}
