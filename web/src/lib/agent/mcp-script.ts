/**
 * MCP tools through Code mode (docs/product/code.md#mcp-tools-in-code-mode). A server can bring dozens of tools,
 * and every definition would go with every request. With Code mode on, an MCP server's tools aren't sent as tools:
 * the agent reaches them from `run_script` as `mcp.<server>.<tool>({ ... })`, from a short catalog in that tool's
 * description, and reads a tool's full description and arguments with `describeTool("server.tool")` when it needs
 * them. Each call still goes through the loop like a direct one (deny rules, approvals, hooks). Servers named in
 * Settings → Code → **MCP servers listed directly** keep their tools as tools, and so do a few tools in all
 * (`FEW_TOOLS`): they cost little, and a smaller model calls a tool it sees more surely than one named in a catalog.
 */

import type { McpToolInfo, ToolSpec } from "./tools";

/** One MCP tool as a script sees it (lib/agent/script.ts). */
export interface ScriptMcpTool {
  server: string;
  tool: string;
  /** What the loop calls it: mcp__<server>__<tool>. */
  name: string;
  /** Its full description and arguments, for describeTool. */
  doc: string;
}

/** Up to this many MCP tools go as tools even with Code mode on. */
export const FEW_TOOLS = 8;

/** How much of the run_script description the catalog may take; past it, servers list their tools' names only. */
export const CATALOG_CHARS = 6_000;

const props = (schema: Record<string, unknown>) => {
  const p = schema.properties && typeof schema.properties === "object" ? Object.keys(schema.properties as object) : [];
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  return p.map((k) => (required.has(k) ? k : `${k}?`)).join(", ");
};

const firstSentence = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(.{1,90}?[.!?])(\s|$)/.exec(t);
  return m ? m[1] : t.length > 90 ? `${t.slice(0, 87)}…` : t;
};

/** A key a script can write after a dot (`mcp.github`), or the bracket form (`mcp["my-server"]`). */
const access = (key: string) => (/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`);

/** The scripts' view of the MCP tools in a request, and the catalog text for run_script's description. */
export function scriptMcpTools(mcp: readonly McpToolInfo[]): ScriptMcpTool[] {
  return mcp.map((t) => ({
    server: t.server,
    tool: t.tool,
    name: t.name,
    doc: `mcp${access(t.server)}${access(t.tool)}(${props(t.inputSchema)})${t.readOnly ? " (only reads)" : ""}\n${t.description || t.tool}\nArguments (JSON Schema): ${JSON.stringify(t.inputSchema)}`,
  }));
}

function catalog(tools: readonly McpToolInfo[]): string {
  const servers = [...new Set(tools.map((t) => t.server))];
  const head =
    "\n\nMCP servers' tools are not separate tools here: call them in a script as await mcp.<server>.<tool>({ ...arguments }) (or mcp[\"server-name\"].tool for names with dashes); they return the tool's text and are checked and approved like any call. describeTool(\"server.tool\") returns a tool's full description and arguments, describeTool(\"server\") lists a server's tools. Servers and tools:";
  const full = servers.map((s) => {
    const own = tools.filter((t) => t.server === s);
    return `\n- ${s}: ${own.map((t) => `${t.tool}(${props(t.inputSchema)})${t.description ? ` ${firstSentence(t.description)}` : ""}`).join("; ")}`;
  });
  if (full.join("").length <= CATALOG_CHARS) return head + full.join("");
  const short = servers.map((s) => `\n- ${s}: ${tools.filter((t) => t.server === s).map((t) => t.tool).join(", ")}`).join("");
  return `${head}${short.slice(0, CATALOG_CHARS)}${short.length > CATALOG_CHARS ? "\n(more: call describeTool(\"server\") for each server)" : ""}`;
}

/**
 * The tools a request sends with Code mode on: MCP tools from servers not listed directly move into run_script (its
 * description gets their catalog), so they aren't sent one by one. `scripted` are the ones moved. Without run_script
 * in the list (plan mode without it, a subagent) nothing moves.
 */
export function splitForScript(tools: readonly ToolSpec[], mcp: readonly McpToolInfo[], direct: readonly string[]): { sent: ToolSpec[]; scripted: ScriptMcpTool[] } {
  const offered = new Set(tools.map((t) => t.function.name));
  const listed = new Set(direct);
  const moved = mcp.filter((t) => offered.has(t.name) && !listed.has(t.server));
  if (!moved.length || !offered.has("run_script")) return { sent: [...tools], scripted: [] };
  // A few: sent as tools, and a script can still call them.
  if (moved.length <= FEW_TOOLS) return { sent: [...tools], scripted: scriptMcpTools(moved) };
  const names = new Set(moved.map((t) => t.name));
  const sent = tools
    .filter((t) => !names.has(t.function.name))
    .map((t) => (t.function.name === "run_script" ? { ...t, function: { ...t.function, description: t.function.description + catalog(moved) } } : t));
  return { sent, scripted: scriptMcpTools(moved) };
}
