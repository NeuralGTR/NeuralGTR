/**
 * The parts of the MCP revision without a handshake (2026-07-28 and later, "modern") that the client in mcp.ts needs:
 * the metadata every request carries, the HTTP headers that repeat it, and telling its errors from an older server's
 * (docs/product/code.md#mcp-protocol-versions). Pure.
 */

export const MODERN_VERSION = "2026-07-28";

const META = "io.modelcontextprotocol/";
export const SUBSCRIPTION_META = `${META}subscriptionId`;

export const modernMeta = (capabilities: Record<string, unknown>) => ({
  [`${META}protocolVersion`]: MODERN_VERSION,
  [`${META}clientInfo`]: { name: "NeuralGTR Code", version: "1" },
  [`${META}clientCapabilities`]: capabilities,
});

/** The errors only a server of this era answers with; anything else to a first request means an older one. */
export const UNSUPPORTED_VERSION = -32022;
export const isModernError = (code: number) => code === -32020 || code === -32021 || code === UNSUPPORTED_VERSION;

/** A header value as the protocol wants it: plain ASCII as it is, anything else in the Base64 form. */
export function headerValue(v: string): string {
  const plain = /^[\x20-\x7e\t]*$/.test(v) && v === v.trim() && !(v.startsWith("=?base64?") && v.endsWith("?="));
  return plain ? v : `=?base64?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

export interface ParamHeader {
  name: string;
  /** The property's path in the arguments. */
  path: string[];
}

/**
 * The arguments a tool wants repeated as `Mcp-Param-…` headers (`x-mcp-header` in its schema), or null when the schema
 * marks them in a way the protocol forbids: such a tool is left out, as it asks.
 */
export function paramHeaders(schema: unknown): ParamHeader[] | null {
  const out: ParamHeader[] = [];
  let bad = false;
  const walk = (v: unknown, path: string[], reachable: boolean) => {
    if (bad || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, path, false));
    const o = v as Record<string, unknown>;
    if ("x-mcp-header" in o) {
      const name = o["x-mcp-header"];
      const taken = typeof name === "string" && out.some((h) => h.name.toLowerCase() === name.toLowerCase());
      if (!reachable || !path.length || typeof name !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || taken || !["string", "integer", "boolean"].includes(String(o.type))) {
        bad = true;
        return;
      }
      out.push({ name, path });
    }
    for (const [k, x] of Object.entries(o)) {
      if (k === "properties" && x && typeof x === "object" && !Array.isArray(x)) for (const [p, s] of Object.entries(x)) walk(s, [...path, p], reachable);
      // A default, an example or an enum is a value, not a schema.
      else if (!["default", "examples", "enum", "const", "x-mcp-header"].includes(k)) walk(x, path, false);
    }
  };
  walk(schema, [], true);
  return bad ? null : out;
}

/** The headers of one request: its method, what it names, and the arguments its tool wants repeated. */
export function modernHeaders(method: string, params: unknown, repeat: readonly ParamHeader[] = []): Record<string, string> {
  const p = (params && typeof params === "object" ? params : {}) as { name?: unknown; uri?: unknown; arguments?: unknown };
  const out: Record<string, string> = { "MCP-Protocol-Version": MODERN_VERSION, "Mcp-Method": method };
  const name = method === "resources/read" ? p.uri : method === "tools/call" || method === "prompts/get" ? p.name : undefined;
  if (typeof name === "string") out["Mcp-Name"] = headerValue(name);
  for (const h of repeat) {
    let v: unknown = p.arguments;
    for (const k of h.path) v = v && typeof v === "object" && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined;
    if (typeof v === "string" || typeof v === "boolean" || Number.isSafeInteger(v)) out[`Mcp-Param-${h.name}`] = headerValue(String(v));
  }
  return out;
}
