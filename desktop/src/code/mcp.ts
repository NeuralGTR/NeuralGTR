/**
 * A small MCP client for NeuralGTR Code (docs/product/desktop.md#mcp-servers): the parts of the Model Context
 * Protocol a coding agent needs (initialize, list tools, call a tool) over the two standard transports, stdio
 * (a local program) and Streamable HTTP (a remote server). Our own code rather than the SDK, which brings a web
 * server's worth of dependencies into an app that has none (docs/project/decisions.md).
 *
 * Which servers run, the sandbox they run in and who approved them is decided in mcp-host.ts.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";

import { ToolError, WHOLE_OUTPUT, clip } from "./rules.js";

export const PROTOCOL_VERSION = "2025-06-18";

export type McpServer =
  | { type: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { type: "http"; url: string; headers: Record<string, string> };

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server says the tool only reads (annotations.readOnlyHint). */
  readOnly: boolean;
}

const NAME = /^[A-Za-z0-9_-]{1,40}$/;
const strings = (v: unknown): Record<string, string> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) if (/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/.test(k) && typeof x === "string") out[k] = x;
  return out;
};

/** One server's settings, checked: a program and its arguments, or an http(s) URL without credentials in it. */
export function parseServer(name: string, v: unknown): McpServer {
  if (!NAME.test(name)) throw new ToolError(`MCP server name "${name.slice(0, 50)}" may use letters, numbers, - and _ only.`);
  if (!v || typeof v !== "object") throw new ToolError(`MCP server ${name} must be an object.`);
  const o = v as Record<string, unknown>;
  if (typeof o.url === "string" || o.type === "http" || o.type === "streamable-http") {
    let u: URL;
    try {
      u = new URL(String(o.url ?? ""));
    } catch {
      throw new ToolError(`MCP server ${name}: url is not a valid address.`);
    }
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) throw new ToolError(`MCP server ${name}: use an http(s) address without a user name or password in it.`);
    return { type: "http", url: u.toString(), headers: strings(o.headers) };
  }
  if (typeof o.command !== "string" || !o.command.trim() || o.command.length > 500) throw new ToolError(`MCP server ${name}: command is empty.`);
  const args = Array.isArray(o.args) ? o.args : [];
  if (args.length > 50 || args.some((a) => typeof a !== "string" || a.length > 2000)) throw new ToolError(`MCP server ${name}: args must be a list of strings.`);
  return { type: "stdio", command: o.command.trim(), args: args as string[], env: strings(o.env) };
}

/** Servers from an `mcpServers` file (the common `.mcp.json` shape). Throws the first problem, naming `file`. */
export function parseMcpConfig(text: string, file = ".mcp.json"): Record<string, McpServer> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ToolError(`${file} is not valid JSON.`);
  }
  const servers = v && typeof v === "object" ? (v as { mcpServers?: unknown }).mcpServers : undefined;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) throw new ToolError(`${file} needs an "mcpServers" object.`);
  const entries = Object.entries(servers);
  if (entries.length > 20) throw new ToolError("At most 20 MCP servers.");
  return Object.fromEntries(entries.map(([name, s]) => [name, parseServer(name, s)]));
}

/**
 * A project's MCP files, relative to its root, in the order they win on a name clash: the `.neuralgtr` folder
 * (docs/product/desktop.md#the-neuralgtr-folder), then the common `.mcp.json` at the root.
 */
export const PROJECT_MCP_FILES = [".neuralgtr/mcp.json", ".mcp.json"] as const;

export interface ProjectMcp {
  servers: Record<string, McpServer>;
  /** The first problem, naming its file; with one, no server of the project starts. */
  error?: string;
  /** What the user approves (trust.ts): every file's text. One file alone hashes as its text, as before. */
  hash: string;
  files: string[];
}

/** The project's servers from the MCP files that exist (`text` read from disk), merged; null when there are none. */
export function projectMcpConfig(found: { file: string; text: string }[]): ProjectMcp | null {
  if (!found.length) return null;
  const hash = createHash("sha256")
    .update(found.length === 1 ? found[0].text : found.map((f) => `${f.file}\0${f.text}`).join("\0"))
    .digest("hex");
  const files = found.map((f) => f.file);
  const servers: Record<string, McpServer> = {};
  try {
    for (const f of found) {
      if (f.text.length > 100_000) throw new ToolError(`${f.file} is too big.`);
      for (const [name, s] of Object.entries(parseMcpConfig(f.text, f.file))) if (!(name in servers)) servers[name] = s;
    }
  } catch (e) {
    return { servers: {}, error: e instanceof Error ? e.message : String(e), hash, files };
  }
  if (Object.keys(servers).length > 20) return { servers: {}, error: "At most 20 MCP servers.", hash, files };
  return { servers, hash, files };
}

export const serverHash = (s: McpServer) => createHash("sha256").update(JSON.stringify(s)).digest("hex").slice(0, 16);

/**
 * The name the model sees: `mcp__<server>__<tool>`, letters, numbers, _ and - only and at most 64 characters
 * (what tool-calling APIs accept); a longer one is cut and given a short hash so names stay unique.
 */
export function mcpToolName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  const full = `mcp__${clean(server)}__${clean(tool)}`;
  if (full.length <= 64) return full;
  const h = createHash("sha256").update(`${server}/${tool}`).digest("hex").slice(0, 6);
  return `${full.slice(0, 57)}_${h}`;
}

/**
 * The native dialog's text before a chat's MCP call that may change something (docs/product/desktop.md#mcp-servers-in-chats):
 * which server and tool, and the arguments as the model wrote them, so the user sees what it will send.
 */
export function chatCallQuestion(name: string, args: Record<string, unknown>): { message: string; detail: string } {
  const [, server = "?", tool = name] = name.split("__");
  let shown = JSON.stringify(args, null, 2);
  if (shown.length > 1500) shown = `${shown.slice(0, 1500)}\n…`;
  return {
    message: `Let the model use ${tool} on your MCP server ${server}?`,
    detail: `A chat wants to call this tool with:\n\n${shown}\n\nThe server doesn't mark it as only reading, so it may change something. Allow it only if this is what you asked for.`,
  };
}

/** A tool list from `tools/list`, cleaned (names, a schema the model can use). */
export function parseTools(v: unknown): McpTool[] {
  const list = v && typeof v === "object" ? (v as { tools?: unknown }).tools : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((t): McpTool[] => {
    if (!t || typeof t !== "object" || typeof (t as { name?: unknown }).name !== "string") return [];
    const o = t as { name: string; description?: unknown; title?: unknown; inputSchema?: unknown; annotations?: { readOnlyHint?: unknown } };
    const schema = o.inputSchema && typeof o.inputSchema === "object" && !Array.isArray(o.inputSchema) ? (o.inputSchema as Record<string, unknown>) : {};
    return [
      {
        name: o.name.slice(0, 128),
        description: String(o.description ?? o.title ?? "").slice(0, 2000),
        inputSchema: { type: "object", properties: {}, ...schema },
        readOnly: o.annotations?.readOnlyHint === true,
      },
    ];
  });
}

/** A `tools/call` result as the agent's tool result: its text, the first image, or a ToolError when the tool failed. */
export function toolResult(v: unknown): { output: string; image?: string } {
  const r = (v && typeof v === "object" ? v : {}) as { content?: unknown; structuredContent?: unknown; isError?: unknown };
  const parts: string[] = [];
  let image: string | undefined;
  for (const c of Array.isArray(r.content) ? r.content : []) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    if (o.type === "text" && typeof o.text === "string") parts.push(o.text);
    else if (o.type === "image" && typeof o.data === "string" && typeof o.mimeType === "string" && /^image\/(png|jpeg|gif|webp)$/.test(o.mimeType)) {
      if (!image && o.data.length < 8_000_000) image = `data:${o.mimeType};base64,${o.data}`;
      parts.push("[image]");
    } else if (o.type === "resource" && o.resource && typeof o.resource === "object") {
      const res = o.resource as Record<string, unknown>;
      parts.push(typeof res.text === "string" ? res.text : `[resource ${String(res.uri ?? "")}]`);
    } else if (o.type === "resource_link") parts.push(`[link ${String(o.uri ?? "")}]`);
  }
  if (!parts.length && r.structuredContent !== undefined) parts.push(JSON.stringify(r.structuredContent, null, 2));
  const output = clip(parts.join("\n\n") || "(no output)", WHOLE_OUTPUT);
  if (r.isError === true) throw new ToolError(output);
  return image ? { output, image } : { output };
}

/** JSON-RPC messages from a Server-Sent Events body (Streamable HTTP's streamed replies). */
export function sseMessages(text: string): unknown[] {
  const out: unknown[] = [];
  for (const block of text.replace(/\r\n/g, "\n").split("\n\n")) {
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      out.push(JSON.parse(data));
    } catch {
      // not JSON: skip
    }
  }
  return out;
}

type Rpc = { jsonrpc: "2.0"; id?: number; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } };

interface Transport {
  request(msg: Rpc, signal: AbortSignal): Promise<Rpc>;
  notify(msg: Rpc): Promise<void>;
  close(): void;
}

/** A local server: a program speaking newline-delimited JSON-RPC on stdin and stdout. */
export class StdioTransport implements Transport {
  private child: ChildProcess;
  private pending = new Map<number, { resolve: (m: Rpc) => void; reject: (e: Error) => void }>();
  private buffer = "";
  private stderr = "";
  private exited: string | null = null;

  constructor(command: string, args: string[], opts: { cwd: string; env: Record<string, string> }) {
    this.child = spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    this.child.stdout?.on("data", (d: Buffer) => this.read(d.toString("utf8")));
    this.child.stderr?.on("data", (d: Buffer) => (this.stderr = (this.stderr + d.toString("utf8")).slice(-4000)));
    const fail = (why: string) => {
      this.exited = why;
      for (const p of this.pending.values()) p.reject(new ToolError(`${why}${this.stderr.trim() ? `\n${this.stderr.trim().slice(-1500)}` : ""}`));
      this.pending.clear();
    };
    this.child.on("error", (e) => fail(`The MCP server couldn't start: ${e.message}`));
    this.child.on("exit", (code) => fail(`The MCP server stopped (exit code ${code}).`));
  }

  private read(chunk: string) {
    this.buffer += chunk;
    if (this.buffer.length > 20_000_000) this.buffer = "";
    let nl: number;
    while ((nl = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg: Rpc;
      try {
        msg = JSON.parse(line) as Rpc;
      } catch {
        continue;
      }
      if (typeof msg.id === "number" && !msg.method) {
        this.pending.get(msg.id)?.resolve(msg);
        this.pending.delete(msg.id);
      } else if (msg.method && typeof msg.id === "number") {
        // A request from the server (sampling, roots, elicitation): not supported, say so.
        this.write({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Not supported by this client." } });
      }
    }
  }

  private write(msg: Rpc) {
    this.child.stdin?.write(`${JSON.stringify(msg)}\n`);
  }

  request(msg: Rpc, signal: AbortSignal): Promise<Rpc> {
    if (this.exited) return Promise.reject(new ToolError(this.exited));
    return new Promise((resolve, reject) => {
      const id = msg.id as number;
      const onAbort = () => {
        this.pending.delete(id);
        this.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "Stopped" } });
        reject(new ToolError("Stopped."));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: (m) => (signal.removeEventListener("abort", onAbort), resolve(m)),
        reject: (e) => (signal.removeEventListener("abort", onAbort), reject(e)),
      });
      this.write(msg);
    });
  }

  async notify(msg: Rpc): Promise<void> {
    this.write(msg);
  }

  close() {
    try {
      if (this.child.pid) process.kill(-this.child.pid, "SIGTERM");
    } catch {
      this.child.kill();
    }
  }
}

/** A remote server over Streamable HTTP: each message is a POST; the reply is JSON or an event stream. */
export class HttpTransport implements Transport {
  private session: string | null = null;
  private version: string | null = null;

  constructor(
    private url: string,
    private headers: Record<string, string>,
  ) {}

  setVersion(v: string) {
    this.version = v;
  }

  private async post(msg: Rpc, signal?: AbortSignal): Promise<Response> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: {
        ...this.headers,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(this.session ? { "Mcp-Session-Id": this.session } : {}),
        ...(this.version ? { "MCP-Protocol-Version": this.version } : {}),
      },
      body: JSON.stringify(msg),
      signal,
      redirect: "error",
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.session = sid;
    return res;
  }

  async request(msg: Rpc, signal: AbortSignal): Promise<Rpc> {
    const res = await this.post(msg, signal).catch((e: unknown) => {
      throw new ToolError(signal.aborted ? "Stopped." : `Couldn't reach the MCP server: ${e instanceof Error ? e.message : String(e)}`);
    });
    if (res.status === 401 || res.status === 403) throw new ToolError(`The MCP server refused the request (${res.status}). Check its sign-in token in Settings → Code.`);
    if (!res.ok) throw new ToolError(`The MCP server answered ${res.status} ${res.statusText}.`);
    const type = res.headers.get("content-type") ?? "";
    const text = await res.text();
    if (text.length > 20_000_000) throw new ToolError("The MCP server's reply is too big.");
    const msgs = type.includes("text/event-stream") ? sseMessages(text) : [JSON.parse(text) as unknown];
    const reply = msgs.flat().find((m): m is Rpc => !!m && typeof m === "object" && (m as Rpc).id === msg.id);
    if (!reply) throw new ToolError("The MCP server didn't answer the request.");
    return reply;
  }

  async notify(msg: Rpc): Promise<void> {
    await this.post(msg).catch(() => undefined);
  }

  close() {
    if (this.session)
      void fetch(this.url, { method: "DELETE", headers: { ...this.headers, "Mcp-Session-Id": this.session }, redirect: "error" }).catch(() => undefined);
  }
}

/** A connected server: initialize once, then list and call tools. */
export class McpClient {
  private nextId = 1;
  serverName = "";

  constructor(private transport: Transport) {}

  private async call(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    const reply = await this.transport.request({ jsonrpc: "2.0", id: this.nextId++, method, params }, signal);
    if (reply.error) throw new ToolError(`MCP error ${reply.error.code}: ${String(reply.error.message).slice(0, 2000)}`);
    return reply.result;
  }

  async connect(signal: AbortSignal): Promise<void> {
    const r = (await this.call(
      "initialize",
      { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "NeuralGTR Code", version: "1" } },
      signal,
    )) as { protocolVersion?: string; serverInfo?: { name?: string } } | undefined;
    this.serverName = String(r?.serverInfo?.name ?? "");
    if (this.transport instanceof HttpTransport) this.transport.setVersion(r?.protocolVersion ?? PROTOCOL_VERSION);
    await this.transport.notify({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  async listTools(signal: AbortSignal): Promise<McpTool[]> {
    const out: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = (await this.call("tools/list", cursor ? { cursor } : {}, signal)) as { nextCursor?: unknown } | undefined;
      out.push(...parseTools(r));
      cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor || out.length >= 200) break;
    }
    return out.slice(0, 200);
  }

  async callTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<{ output: string; image?: string }> {
    return toolResult(await this.call("tools/call", { name, arguments: args }, signal));
  }

  close() {
    this.transport.close();
  }
}

/** Runs `fn` with a signal that ends after `ms` or when `outer` ends. */
export async function withTimeout<T>(ms: number, outer: AbortSignal | undefined, fn: (signal: AbortSignal) => Promise<T>, what: string): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const stop = () => ctl.abort();
  outer?.addEventListener("abort", stop, { once: true });
  try {
    return await fn(ctl.signal);
  } catch (e) {
    if (ctl.signal.aborted && !outer?.aborted) throw new ToolError(`${what} took longer than ${Math.round(ms / 1000)} s.`);
    throw e;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", stop);
  }
}
