/** The user's MCP servers as the editor in Settings → Code has them, one row of text fields each (docs/product/code.md#mcp-servers). */

import { parseSecrets } from "@/lib/connectors/secrets";

import type { McpServerInput, McpServerView } from "./sessions";

/**
 * `secrets` holds env (local) or header (remote) lines: `KEY=value` sets a value, a bare `KEY` keeps the one already
 * stored (the desktop app never sends stored values back).
 */
export type McpRow = { name: string; type: "stdio" | "http"; command: string; args: string; url: string; secrets: string };

export const mcpRow = (s: McpServerView): McpRow => ({
  name: s.name,
  type: s.type,
  command: s.command ?? "",
  args: (s.args ?? []).map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(" "),
  url: s.url ?? "",
  secrets: (s.type === "stdio" ? s.envKeys : s.headerKeys).join("\n"),
});

/** Splits an args line on spaces, keeping "quoted parts" together. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]);
  return out;
}

export const mcpInput = (r: McpRow): McpServerInput =>
  r.type === "stdio"
    ? { name: r.name.trim(), type: "stdio", command: r.command.trim(), args: splitArgs(r.args), env: parseSecrets(r.secrets, false) }
    : { name: r.name.trim(), type: "http", url: r.url.trim(), headers: parseSecrets(r.secrets, true) };

export const MCP_EXAMPLES: { id: "local" | "remote"; row: McpRow }[] = [
  { id: "local", row: { name: "filesystem", type: "stdio", command: "npx", args: "-y @modelcontextprotocol/server-filesystem .", url: "", secrets: "" } },
  { id: "remote", row: { name: "remote", type: "http", command: "", args: "", url: "https://example.com/mcp", secrets: "Authorization: Bearer YOUR_TOKEN" } },
];
