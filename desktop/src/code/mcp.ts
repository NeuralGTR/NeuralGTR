/**
 * A small MCP client for NeuralGTR Code (docs/product/code.md#mcp-servers): the parts of the Model Context
 * Protocol a coding agent needs (connect, list and call tools, list and read resources, hear when they change, answer a
 * server's input form) over the two standard transports, stdio (a local program) and Streamable HTTP (a remote server, with an
 * OAuth token from mcp-auth.ts when it asks for a sign-in). Our own code rather than the SDK, which brings a web
 * server's worth of dependencies into an app that has none (docs/project/decisions.md).
 *
 * Which servers run, the sandbox they run in and who approved them is decided in mcp-host.ts.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";

import { onHost } from "./host-command.js";
import { SUBSCRIPTION_META, UNSUPPORTED_VERSION, isModernError, modernHeaders, modernMeta, paramHeaders, type ParamHeader } from "./mcp-modern.js";
import { ToolError, WHOLE_OUTPUT, clip } from "./rules.js";
import { translator } from "../i18n.js";
import { toolUi, type ToolUi } from "@/lib/tools/mcp-apps";

const say = translator("desktop.computer");

/** The newest version with a handshake we speak; servers without one get mcp-modern.ts's. */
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
  /** Its app's page and who may call it (docs/product/code.md#mcp-apps). A tool only for apps is never offered to the model. */
  ui: ToolUi;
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
 * (docs/product/code.md#the-neuralgtr-folder), then the common `.mcp.json` at the root.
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
 * The native dialog's text before a chat's MCP call that may change something (docs/product/code.md#mcp-servers-in-chats):
 * which server and tool, and the arguments as the model wrote them, so the user sees what it will send.
 */
const shownArgs = (args: Record<string, unknown>) => {
  const shown = JSON.stringify(args, null, 2);
  return shown.length > 1500 ? `${shown.slice(0, 1500)}\n…` : shown;
};

/** The same before a call an app makes (docs/product/code.md#mcp-apps): it says that the server's page asks, not the model. */
export const appCallQuestion = (server: string, tool: string, args: Record<string, unknown>): { message: string; detail: string } => ({
  message: say("mcpAppMessage", { tool, server }),
  detail: say("mcpAppDetail", { server, args: shownArgs(args) }),
});

export function chatCallQuestion(name: string, args: Record<string, unknown>): { message: string; detail: string } {
  const [, server = "?", tool = name] = name.split("__");
  const shown = shownArgs(args);
  return {
    message: say("mcpChatMessage", { tool, server }),
    detail: say("mcpChatDetail", { args: shown }),
  };
}

/** A tool list from `tools/list`, cleaned (names, a schema the model can use). */
export function parseTools(v: unknown): McpTool[] {
  const list = v && typeof v === "object" ? (v as { tools?: unknown }).tools : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((t): McpTool[] => {
    if (!t || typeof t !== "object" || typeof (t as { name?: unknown }).name !== "string") return [];
    const o = t as { name: string; description?: unknown; title?: unknown; inputSchema?: unknown; annotations?: { readOnlyHint?: unknown }; _meta?: unknown };
    const schema = o.inputSchema && typeof o.inputSchema === "object" && !Array.isArray(o.inputSchema) ? (o.inputSchema as Record<string, unknown>) : {};
    return [
      {
        name: o.name.slice(0, 128),
        description: String(o.description ?? o.title ?? "").slice(0, 2000),
        inputSchema: { type: "object", properties: {}, ...schema },
        readOnly: o.annotations?.readOnlyHint === true,
        ui: toolUi(o._meta),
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

type Rpc = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } };

/** A JSON-RPC error the server answered with. */
export class McpError extends ToolError {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(`MCP error ${code}: ${message.slice(0, 2000)}`);
  }
}

/**
 * Which kind of server it is: "modern" ones take every request on its own (mcp-modern.ts), "legacy" ones want an
 * `initialize` handshake first. Worked out in `McpClient.connect`.
 */
export type Era = "modern" | "legacy";

/** Answers a request the server sends us (elicitation); throws `MethodNotFound` for one we don't take. */
export type ServerRequestHandler = (method: string, params: unknown) => Promise<unknown>;

class MethodNotFound extends Error {}

/** The reply to a request from the server: its handler's result, or a JSON-RPC error. */
async function answerServer(handler: ServerRequestHandler | null, msg: Rpc): Promise<Rpc> {
  try {
    if (!handler || !msg.method) throw new MethodNotFound();
    return { jsonrpc: "2.0", id: msg.id, result: await handler(msg.method, msg.params) };
  } catch (e) {
    if (e instanceof MethodNotFound) return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Not supported by this client." } };
    return { jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: e instanceof Error ? e.message.slice(0, 500) : "Failed." } };
  }
}

interface Transport {
  era: Era;
  /** `endless`: the reply comes only when a subscription ends, with notifications before it. */
  request(msg: Rpc, signal: AbortSignal, opts?: { repeat?: readonly ParamHeader[]; endless?: boolean }): Promise<Rpc>;
  notify(msg: Rpc): Promise<void>;
  /** An older server's own stream of notifications, for transports that need one opened; resolves when it ends. */
  listen(signal: AbortSignal): Promise<void>;
  close(): void;
  /** What the server says without being asked (a resource changed). */
  onNotification: ((method: string, params: unknown) => void) | null;
  /** Requests from the server (sampling, roots, elicitation) go here. */
  onRequest: ServerRequestHandler | null;
}

/**
 * The connection to a server is gone: its program ended, or a remote server no longer knows the session. `sent` says
 * whether the request had reached it, so it may already have done what was asked (`callReconnecting`).
 */
export class McpClosed extends ToolError {
  constructor(
    message: string,
    readonly sent: boolean,
  ) {
    super(message);
  }
}

/** Where a call gets its connection: `get` connects when there is none, `drop` forgets one that is gone. */
export interface Reconnecting<C> {
  get(): Promise<C>;
  drop(c: C): void;
}

/**
 * Runs `use` on a connection, connecting again once when it turns out to be gone (docs/product/code.md#mcp-servers). A
 * request that may already have run is sent again only when it just reads (`readOnly`); otherwise the model is told, and
 * its next call finds a fresh connection.
 */
export async function callReconnecting<C, T>(conn: Reconnecting<C>, readOnly: boolean, use: (c: C) => Promise<T>): Promise<T> {
  const c = await conn.get();
  try {
    return await use(c);
  } catch (e) {
    if (!(e instanceof McpClosed)) throw e;
    conn.drop(c);
    if (e.sent && !readOnly)
      throw new ToolError(`${e.message}\nIt ended while this call was running, so the call may or may not have taken effect. Check before calling it again; the next call starts the server again.`);
  }
  const again = await conn.get();
  try {
    return await use(again);
  } catch (e) {
    if (e instanceof McpClosed) conn.drop(again);
    throw e;
  }
}

/** A local server: a program speaking newline-delimited JSON-RPC on stdin and stdout. */
export class StdioTransport implements Transport {
  private child: ChildProcess;
  private pending = new Map<number, { resolve: (m: Rpc) => void; reject: (e: Error) => void }>();
  private buffer = "";
  private stderr = "";
  private exited: string | null = null;
  era: Era = "legacy";
  onRequest: ServerRequestHandler | null = null;
  onNotification: Transport["onNotification"] = null;

  constructor(command: string, args: string[], opts: { cwd: string; env: Record<string, string> }) {
    const [c, a, env] = onHost(command, args, opts.cwd, opts.env);
    this.child = spawn(c, a, { cwd: opts.cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true, windowsHide: true });
    this.child.stdout?.on("data", (d: Buffer) => this.read(d.toString("utf8")));
    this.child.stderr?.on("data", (d: Buffer) => (this.stderr = (this.stderr + d.toString("utf8")).slice(-4000)));
    // Writing to a program that just ended fails with an error event here; `exit` says what happened.
    this.child.stdin?.on("error", () => undefined);
    const fail = (why: string) => {
      this.exited ??= why;
      for (const p of this.pending.values()) p.reject(new McpClosed(this.why(), true));
      this.pending.clear();
    };
    this.child.on("error", (e) => fail(`The MCP server couldn't start: ${e.message}`));
    this.child.on("exit", (code) => fail(`The MCP server stopped (exit code ${code}).`));
  }

  /** Why the program ended, with the end of what it wrote to stderr. */
  private why() {
    return `${this.exited}${this.stderr.trim() ? `\n${this.stderr.trim().slice(-1500)}` : ""}`;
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
      } else if (msg.method && (typeof msg.id === "number" || typeof msg.id === "string")) {
        // A request from the server: answered by the handler (elicitation), or refused.
        void answerServer(this.onRequest, msg).then((reply) => this.write(reply));
      } else if (msg.method === "notifications/cancelled") {
        // The server ends one of our subscriptions.
        const id = (msg.params as { requestId?: unknown } | undefined)?.requestId;
        if (typeof id === "number") {
          this.pending.get(id)?.resolve({ jsonrpc: "2.0", id, result: {} });
          this.pending.delete(id);
        }
      } else if (msg.method) this.onNotification?.(msg.method, msg.params);
    }
  }

  /** Notifications come on stdout with everything else: there is nothing to open, only the program's end to wait for. */
  listen(signal: AbortSignal): Promise<void> {
    if (this.exited) return Promise.reject(new McpClosed(this.why(), false));
    return new Promise((resolve, reject) => {
      this.child.once("exit", () => reject(new McpClosed(this.why(), false)));
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }

  private write(msg: Rpc) {
    this.child.stdin?.write(`${JSON.stringify(msg)}\n`);
  }

  request(msg: Rpc, signal: AbortSignal): Promise<Rpc> {
    if (this.exited) return Promise.reject(new McpClosed(this.why(), false));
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

/** Asked for when an HTTP server answers 401: the sign-in it needs (mcp-auth.ts), from its WWW-Authenticate header. */
export class McpAuthRequired extends ToolError {
  constructor(
    message: string,
    readonly challenge: string,
  ) {
    super(message);
  }
}

/** Where a remote server's OAuth token comes from (mcp-auth.ts); `refresh` trades a refresh token for a new one. */
export interface TokenSource {
  token(): Promise<string | null>;
  refresh(): Promise<boolean>;
}

/**
 * A remote server over Streamable HTTP: each message is a POST; the reply is JSON or an event stream. The stream is
 * read as it comes, so a request the server sends in it (an input form) is answered before its reply arrives.
 */
export class HttpTransport implements Transport {
  private session: string | null = null;
  private version: string | null = null;
  era: Era = "legacy";
  onRequest: ServerRequestHandler | null = null;
  onNotification: Transport["onNotification"] = null;

  constructor(
    private url: string,
    private headers: Record<string, string>,
    private auth: TokenSource | null = null,
  ) {}

  setVersion(v: string) {
    this.version = v;
  }

  /** Your headers and the sign-in's token; a token the user set in the server's headers wins over a sign-in. */
  private async who(): Promise<Record<string, string>> {
    const own = Object.keys(this.headers).some((k) => k.toLowerCase() === "authorization");
    const token = own ? null : await this.auth?.token();
    return { ...this.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  /** An older server's session and version. */
  private sessionHeaders(): Record<string, string> {
    return { ...(this.session ? { "Mcp-Session-Id": this.session } : {}), ...(this.version ? { "MCP-Protocol-Version": this.version } : {}) };
  }

  private async post(msg: Rpc, signal?: AbortSignal, repeat?: readonly ParamHeader[]): Promise<Response> {
    const modern = this.era === "modern";
    const res = await fetch(this.url, {
      method: "POST",
      headers: {
        ...(await this.who()),
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(modern ? modernHeaders(msg.method ?? "", msg.params, repeat) : this.sessionHeaders()),
      },
      body: JSON.stringify(msg),
      signal,
      redirect: "error",
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid && !modern) this.session = sid;
    return res;
  }

  async listen(signal: AbortSignal): Promise<void> {
    const res = await fetch(this.url, { headers: { ...(await this.who()), Accept: "text/event-stream", ...this.sessionHeaders() }, signal, redirect: "error" });
    if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      void res.body?.cancel().catch(() => undefined);
      throw new ToolError(`The MCP server doesn't tell when something changes (it answered ${res.status}).`);
    }
    await this.readStream(res.body, undefined, true).catch((e: unknown) => {
      if (!signal.aborted) throw e;
    });
  }

  async request(msg: Rpc, signal: AbortSignal, opts: { repeat?: readonly ParamHeader[]; endless?: boolean } = {}): Promise<Rpc> {
    const send = () =>
      this.post(msg, signal, opts.repeat).catch((e: unknown) => {
        throw new ToolError(signal.aborted ? "Stopped." : `Couldn't reach the MCP server: ${e instanceof Error ? e.message : String(e)}`);
      });
    let res = await send();
    // An expired token: one refresh, then the request again.
    if (res.status === 401 && this.auth && (await this.auth.refresh().catch(() => false))) res = await send();
    if (res.status === 401) {
      const challenge = res.headers.get("www-authenticate") ?? "";
      throw new McpAuthRequired(
        this.auth ? "The MCP server needs you to sign in. Use Sign in next to it in Settings → Code → MCP servers." : "The MCP server refused the request (401). Check its sign-in token in Settings → Code.",
        challenge,
      );
    }
    if (res.status === 403) throw new ToolError("The MCP server refused the request (403). Check its sign-in or token in Settings → Code.");
    if (!res.ok) {
      if (this.era === "modern") {
        // Its errors come with an HTTP status of their own; the JSON-RPC one says what is wrong.
        const reply = await res.json().catch(() => null) as Rpc | null;
        if (reply && typeof reply === "object" && typeof reply.error?.code === "number") return reply;
        throw new ToolError(`The MCP server answered ${res.status} ${res.statusText}.`);
      }
      // A session the server no longer knows (it restarted, or the session expired) is refused before anything runs:
      // 404 in the protocol, 400 naming the session from some servers.
      const refused = `The MCP server answered ${res.status} ${res.statusText}.`;
      const expired = !!this.session && (res.status === 404 || (res.status === 400 && /session/i.test((await res.text().catch(() => "")).slice(0, 2000))));
      throw expired ? new McpClosed(refused, false) : new ToolError(refused);
    }
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("text/event-stream") || !res.body) {
      const text = await res.text();
      if (text.length > 20_000_000) throw new ToolError("The MCP server's reply is too big.");
      const reply = [JSON.parse(text) as unknown].flat().find((m): m is Rpc => !!m && typeof m === "object" && (m as Rpc).id === msg.id);
      if (!reply) throw new ToolError("The MCP server didn't answer the request.");
      return reply;
    }
    const reply = await this.readStream(res.body, msg.id, opts.endless);
    if (!reply) throw new ToolError("The MCP server didn't answer the request.");
    return reply;
  }

  /**
   * Reads an event stream until the reply to `id`, answering the server's own requests on the way; null when it ends
   * without one. An `endless` one is bounded per message, not as a whole.
   */
  private async readStream(body: ReadableStream<Uint8Array>, id: Rpc["id"], endless = false): Promise<Rpc | null> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let total = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (value) {
          total = endless ? buffer.length + value.length : total + value.length;
          if (total > 20_000_000) throw new ToolError("The MCP server's reply is too big.");
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        }
        // The last event may end without its blank line.
        if (done) buffer += "\n\n";
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          for (const m of sseMessages(block)) {
            if (!m || typeof m !== "object") continue;
            const r = m as Rpc;
            if (r.method && r.id !== undefined) void answerServer(this.onRequest, r).then((reply) => this.notify(reply));
            else if (r.method) this.onNotification?.(r.method, r.params);
            else if (id !== undefined && r.id === id) return r;
          }
        }
        if (done) return null;
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  }

  async notify(msg: Rpc): Promise<void> {
    // Over HTTP a modern server is told nothing outside a request: closing the request's stream is what cancels it.
    if (this.era === "modern") return;
    await this.post(msg).catch(() => undefined);
  }

  close() {
    if (this.session)
      void fetch(this.url, { method: "DELETE", headers: { ...this.headers, "Mcp-Session-Id": this.session }, redirect: "error" }).catch(() => undefined);
  }
}

export interface McpResource {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

/** A `resources/list` page, cleaned. */
export function parseResources(v: unknown): McpResource[] {
  const list = v && typeof v === "object" ? (v as { resources?: unknown }).resources : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((r): McpResource[] => {
    if (!r || typeof r !== "object" || typeof (r as { uri?: unknown }).uri !== "string") return [];
    const o = r as Record<string, unknown>;
    return [
      {
        uri: String(o.uri).slice(0, 2000),
        name: String(o.name ?? o.title ?? o.uri).slice(0, 200),
        description: String(o.description ?? "").slice(0, 500),
        mimeType: String(o.mimeType ?? "").slice(0, 100),
      },
    ];
  });
}

/** A `resources/read` result as a tool result: the text of each part, the first image, other binary parts named. */
export function resourceResult(v: unknown): { output: string; image?: string } {
  const contents = v && typeof v === "object" ? (v as { contents?: unknown }).contents : undefined;
  const parts: string[] = [];
  let image: string | undefined;
  for (const c of Array.isArray(contents) ? contents : []) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const mime = String(o.mimeType ?? "");
    if (typeof o.text === "string") parts.push(o.text);
    else if (typeof o.blob === "string" && /^image\/(png|jpeg|gif|webp)$/.test(mime) && !image && o.blob.length < 8_000_000) {
      image = `data:${mime};base64,${o.blob}`;
      parts.push(`[image ${String(o.uri ?? "")}]`);
    } else if (typeof o.blob === "string") parts.push(`[binary ${String(o.uri ?? "")}, ${mime || "unknown type"}, about ${Math.round((o.blob.length * 3) / 4)} bytes]`);
  }
  const output = clip(parts.join("\n\n") || "(empty resource)", WHOLE_OUTPUT);
  return image ? { output, image } : { output };
}

/** One field of a server's input form (elicitation): the flat, primitive properties the protocol allows. */
export interface FormField {
  name: string;
  type: "string" | "number" | "integer" | "boolean";
  title: string;
  description: string;
  required: boolean;
  /** A choice from a list; `labels` are what the user sees, in the same order. */
  options?: string[];
  labels?: string[];
  format?: "email" | "uri" | "date" | "date-time";
  min?: number;
  max?: number;
  default?: string | number | boolean;
}

export interface FormRequest {
  message: string;
  fields: FormField[];
}

/**
 * An `elicitation/create` request, checked (the boundary: it comes from the server). Only the flat schema the
 * protocol defines is accepted; anything else is refused, so the form the user sees is exactly what is sent back.
 */
export function parseElicitation(params: unknown): FormRequest {
  const p = (params && typeof params === "object" ? params : {}) as { message?: unknown; requestedSchema?: unknown };
  const message = typeof p.message === "string" ? p.message.trim().slice(0, 2000) : "";
  if (!message) throw new ToolError("The server's form has no message.");
  const schema = (p.requestedSchema && typeof p.requestedSchema === "object" ? p.requestedSchema : {}) as { properties?: unknown; required?: unknown };
  const props = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties) ? (schema.properties as Record<string, unknown>) : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === "string") : []);
  const entries = Object.entries(props);
  if (entries.length > 20) throw new ToolError("The server's form has too many fields.");
  const fields = entries.map(([name, raw]): FormField => {
    const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(name)) throw new ToolError("The server's form has a field with a bad name.");
    const type = o.type;
    if (type !== "string" && type !== "number" && type !== "integer" && type !== "boolean") throw new ToolError(`The server's form field ${name} isn't a text, number or yes/no field.`);
    const f: FormField = {
      name,
      type,
      title: String(o.title ?? name).slice(0, 200),
      description: String(o.description ?? "").slice(0, 500),
      required: required.has(name),
    };
    if (type === "string" && Array.isArray(o.enum)) {
      f.options = o.enum.filter((x): x is string => typeof x === "string").slice(0, 50);
      const names = Array.isArray(o.enumNames) ? o.enumNames : [];
      f.labels = f.options.map((v, i) => (typeof names[i] === "string" ? String(names[i]).slice(0, 200) : v));
    }
    if (type === "string" && (o.format === "email" || o.format === "uri" || o.format === "date" || o.format === "date-time")) f.format = o.format;
    const min = type === "string" ? o.minLength : o.minimum;
    const max = type === "string" ? o.maxLength : o.maximum;
    if (typeof min === "number" && Number.isFinite(min)) f.min = min;
    if (typeof max === "number" && Number.isFinite(max)) f.max = max;
    if (typeof o.default === (type === "integer" ? "number" : type)) f.default = o.default as string | number | boolean;
    return f;
  });
  return { message, fields };
}

/** What the user typed into a form, checked against its fields; throws a plain message for the first problem. */
export function checkFormAnswer(form: FormRequest, content: unknown): Record<string, string | number | boolean> {
  const c = (content && typeof content === "object" && !Array.isArray(content) ? content : {}) as Record<string, unknown>;
  const out: Record<string, string | number | boolean> = {};
  for (const f of form.fields) {
    const v = c[f.name];
    if (v === undefined || v === "" || v === null) {
      if (f.required) throw new ToolError(`${f.title} is required.`);
      continue;
    }
    if (f.type === "boolean") {
      if (typeof v !== "boolean") throw new ToolError(`${f.title} must be yes or no.`);
      out[f.name] = v;
    } else if (f.type === "string") {
      if (typeof v !== "string") throw new ToolError(`${f.title} must be text.`);
      if (f.options && !f.options.includes(v)) throw new ToolError(`Pick one of the choices for ${f.title}.`);
      if (f.min !== undefined && v.length < f.min) throw new ToolError(`${f.title} needs at least ${f.min} characters.`);
      if (f.max !== undefined && v.length > f.max) throw new ToolError(`${f.title} takes at most ${f.max} characters.`);
      if (f.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new ToolError(`${f.title} must be an email address.`);
      out[f.name] = v.slice(0, 10_000);
    } else {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n) || (f.type === "integer" && !Number.isInteger(n))) throw new ToolError(`${f.title} must be ${f.type === "integer" ? "a whole number" : "a number"}.`);
      if (f.min !== undefined && n < f.min) throw new ToolError(`${f.title} must be at least ${f.min}.`);
      if (f.max !== undefined && n > f.max) throw new ToolError(`${f.title} must be at most ${f.max}.`);
      out[f.name] = n;
    }
  }
  return out;
}

/** How the user answered a form: sent (with what they typed), declined, or closed without answering. */
export type FormAnswer = { action: "accept"; content: Record<string, string | number | boolean> } | { action: "decline" } | { action: "cancel" };

/** What changed on a server, as it told us: one resource, or its list of resources, tools or prompts. */
export type McpChange = { kind: "resource"; uri: string; params: Record<string, unknown> } | { kind: "resources" | "tools" | "prompts"; params: Record<string, unknown> };
export interface WatchFor {
  uris: string[];
  lists: ("resources" | "tools" | "prompts")[];
}

const LIST_CHANGED = { "notifications/resources/list_changed": "resources", "notifications/tools/list_changed": "tools", "notifications/prompts/list_changed": "prompts" } as const;

/** A notification as a change, or null for one we don't act on. */
export function changeOf(method: string, params: unknown): McpChange | null {
  const p = (params && typeof params === "object" && !Array.isArray(params) ? params : {}) as Record<string, unknown>;
  const rest = Object.fromEntries(Object.entries(p).filter(([k]) => k !== "_meta"));
  if (method === "notifications/resources/updated") return typeof p.uri === "string" && p.uri.length <= 2000 ? { kind: "resource", uri: p.uri, params: rest } : null;
  return Object.hasOwn(LIST_CHANGED, method) ? { kind: LIST_CHANGED[method as keyof typeof LIST_CHANGED], params: rest } : null;
}

/** How long a server may take to say it is a modern one before the older handshake is tried too. */
const DISCOVER_MS = 2000;
/** How often one call may stop to ask the user for something. */
const MAX_INPUT_ROUNDS = 5;

/** One file of a resource, as the server sent it. */
export interface McpContent {
  uri: string;
  mimeType: string;
  text?: string;
  blob?: string;
  meta: Record<string, unknown>;
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A connected server: connect once, then list and call tools, list and read resources, and hear what changes. */
export class McpClient {
  private nextId = 1;
  serverName = "";
  /** The server offers resources (`capabilities.resources`). */
  hasResources = false;
  /** Its extensions, by their ids, with each one's settings. */
  extensions: Record<string, unknown> = {};
  /** The arguments each tool wants repeated as headers (modern servers over HTTP). */
  private repeats = new Map<string, ParamHeader[]>();
  private watchers = new Set<(method: string, params: unknown) => void>();

  /**
   * `ask` shows a server's input form to the user; without it, the client doesn't offer forms. `offers`: the extensions
   * this client says it supports.
   */
  constructor(
    private transport: Transport,
    private ask: ((form: FormRequest, signal: AbortSignal) => Promise<FormAnswer>) | null = null,
    private offers: Record<string, unknown> = {},
  ) {
    transport.onRequest = async (method, params) => {
      if (method === "ping") return {};
      if (method !== "elicitation/create" || !this.ask) throw new MethodNotFound();
      return this.answerForm(params);
    };
    transport.onNotification = (method, params) => {
      for (const w of this.watchers) w(method, params);
    };
  }

  /** It speaks the protocol without a handshake, which the extensions need. */
  get modern(): boolean {
    return this.transport.era === "modern";
  }

  private async answerForm(params: unknown): Promise<FormAnswer> {
    let form: FormRequest;
    try {
      form = parseElicitation(params);
    } catch {
      // A form we can't show the user exactly is declined, never half shown.
      return { action: "decline" };
    }
    return this.ask ? this.ask(form, AbortSignal.timeout(10 * 60_000)).catch(() => ({ action: "cancel" as const })) : { action: "decline" };
  }

  private capabilities(): Record<string, unknown> {
    const forms = this.transport.era === "modern" ? { form: {} } : {};
    return { ...(this.ask ? { elicitation: forms } : {}), ...(Object.keys(this.offers).length ? { extensions: this.offers } : {}) };
  }

  private async call(method: string, params: Record<string, unknown>, signal: AbortSignal, opts: { repeat?: readonly ParamHeader[]; endless?: boolean; id?: number } = {}): Promise<unknown> {
    const modern = this.transport.era === "modern";
    const sent = modern ? { ...params, _meta: { ...record(params._meta), ...modernMeta(this.capabilities()) } } : params;
    const reply = await this.transport.request({ jsonrpc: "2.0", id: opts.id ?? this.nextId++, method, params: sent }, signal, opts);
    if (reply.error) throw new McpError(reply.error.code, String(reply.error.message), reply.error.data);
    return reply.result;
  }

  /**
   * Finds out which kind of server this is and connects (docs/product/code.md#mcp-protocol-versions): a modern one says
   * so to `server/discover`; one that answers anything else, or nothing for a few seconds, gets the older handshake.
   * `era: "legacy"` goes straight to the handshake, for a server known to stop at a request it doesn't know.
   */
  async connect(signal: AbortSignal, era?: Era): Promise<void> {
    if (era === "legacy") return this.handshake(signal);
    this.transport.era = "modern";
    let done = false;
    const give = new AbortController();
    const probe = this.call("server/discover", {}, AbortSignal.any([signal, give.signal])).then(
      (r) => ({ ok: true as const, r }),
      (e: unknown) => ({ ok: false as const, e }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = await Promise.race([probe, new Promise<null>((r) => (timer = setTimeout(() => r(null), DISCOVER_MS)))]);
    clearTimeout(timer);
    if (first?.ok && this.discovered(first.r)) return;
    if (first && !first.ok) {
      const e = first.e;
      if (signal.aborted || e instanceof McpClosed || e instanceof McpAuthRequired) throw e;
      if (e instanceof McpError && isModernError(e.code)) {
        const supported = record(e.data).supported;
        // It names an older version we do speak: that version's handshake. Otherwise there is nothing to agree on.
        if (e.code !== UNSUPPORTED_VERSION || !Array.isArray(supported) || !supported.some((v) => typeof v === "string" && v < "2026")) throw e;
      }
      return this.handshake(signal);
    }
    // No answer yet, perhaps because it is still starting: whichever of the two it understands counts.
    const late = probe.then((p) => {
      if (!p.ok || done || !this.discovered(p.r, true)) throw new ToolError("Not a modern server.");
    });
    const older = this.handshake(signal);
    try {
      await Promise.any([late, older]);
    } catch {
      await older;
    } finally {
      done = true;
      give.abort();
    }
  }

  /** Takes a `server/discover` answer; false when it isn't one. */
  private discovered(v: unknown, late = false): boolean {
    const r = record(v);
    if (!Array.isArray(r.supportedVersions)) return false;
    if (late) this.transport.era = "modern";
    this.serverName = String(record(record(r._meta)["io.modelcontextprotocol/serverInfo"]).name ?? "");
    this.learn(r.capabilities);
    return true;
  }

  private learn(capabilities: unknown) {
    const c = record(capabilities);
    this.hasResources = !!c.resources;
    this.extensions = record(c.extensions);
  }

  private async handshake(signal: AbortSignal): Promise<void> {
    this.transport.era = "legacy";
    const r = record(await this.call("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: this.capabilities(), clientInfo: { name: "NeuralGTR Code", version: "1" } }, signal));
    this.serverName = String(record(r.serverInfo).name ?? "");
    this.learn(r.capabilities);
    if (this.transport instanceof HttpTransport) this.transport.setVersion(typeof r.protocolVersion === "string" ? r.protocolVersion : PROTOCOL_VERSION);
    await this.transport.notify({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  /**
   * A request a modern server may answer by asking the user something first (`input_required`): the forms are shown and
   * the request is sent again with the answers. An older server asks in the middle of the call instead (`onRequest`).
   */
  private async callAsking(method: string, params: Record<string, unknown>, signal: AbortSignal, repeat?: readonly ParamHeader[]): Promise<unknown> {
    let more: Record<string, unknown> = {};
    for (let round = 0; round <= MAX_INPUT_ROUNDS; round++) {
      const r = record(await this.call(method, { ...params, ...more }, signal, { repeat }));
      if (r.resultType !== "input_required") return r;
      const answers: Record<string, unknown> = {};
      for (const [key, asked] of Object.entries(record(r.inputRequests)).slice(0, 10)) {
        const a = record(asked);
        if (a.method !== "elicitation/create" || !this.ask) throw new ToolError(`The MCP server asked for something this app doesn't offer (${String(a.method).slice(0, 60)}).`);
        answers[key] = await this.answerForm(a.params);
        if (signal.aborted) throw new ToolError("Stopped.");
      }
      more = { ...(Object.keys(answers).length ? { inputResponses: answers } : {}), ...(typeof r.requestState === "string" ? { requestState: r.requestState } : {}) };
    }
    throw new ToolError("The MCP server kept asking for more input.");
  }

  /**
   * Hears what changes on the server until `signal` ends or the connection does (then it throws, and the caller may
   * connect again). `ready` runs once the server agreed; one that can't tell about something asked for is refused.
   */
  async watch(want: WatchFor, onChange: (c: McpChange) => void, signal: AbortSignal, ready?: () => void): Promise<void> {
    const wanted = (c: McpChange) => (c.kind === "resource" ? want.uris.includes(c.uri) : want.lists.includes(c.kind));
    const modern = this.transport.era === "modern";
    const id = this.nextId++;
    let missing: string | null = null;
    const stop = new AbortController();
    const end = () => stop.abort();
    signal.addEventListener("abort", end, { once: true });
    const hear = (method: string, params: unknown) => {
      // Several subscriptions share one connection: only this one's messages count.
      if (modern && record(record(params)._meta)[SUBSCRIPTION_META] !== id) return;
      if (method === "notifications/subscriptions/acknowledged") {
        const got = record(record(params).notifications);
        const uris = Array.isArray(got.resourceSubscriptions) ? got.resourceSubscriptions : [];
        missing = want.uris.find((u) => !uris.includes(u)) ?? want.lists.find((l) => got[`${l}ListChanged`] !== true) ?? null;
        if (missing) end();
        else ready?.();
        return;
      }
      const c = changeOf(method, params);
      if (c && wanted(c)) onChange(c);
    };
    this.watchers.add(hear);
    try {
      if (signal.aborted) return;
      if (modern) {
        const notifications = { ...(want.uris.length ? { resourceSubscriptions: want.uris } : {}), ...Object.fromEntries(want.lists.map((l) => [`${l}ListChanged`, true])) };
        await this.call("subscriptions/listen", { notifications }, stop.signal, { endless: true, id });
      } else {
        for (const uri of want.uris) await this.call("resources/subscribe", { uri }, stop.signal);
        ready?.();
        await this.transport.listen(stop.signal);
      }
      if (!signal.aborted) throw new ToolError("The MCP server ended the subscription.");
    } catch (e) {
      if (signal.aborted) return;
      if (missing) throw new ToolError(`The MCP server doesn't tell when ${missing} changes.`);
      throw e;
    } finally {
      signal.removeEventListener("abort", end);
      this.watchers.delete(hear);
      if (!modern && signal.aborted) for (const uri of want.uris) void this.call("resources/unsubscribe", { uri }, AbortSignal.timeout(5000)).catch(() => undefined);
    }
  }

  async listTools(signal: AbortSignal): Promise<McpTool[]> {
    const out: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = (await this.call("tools/list", cursor ? { cursor } : {}, signal)) as { nextCursor?: unknown } | undefined;
      out.push(...parseTools(r).filter((t) => this.repeatable(t)));
      cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor || out.length >= 200) break;
    }
    return out.slice(0, 200);
  }

  /** Remembers which arguments a tool wants repeated as headers; false for a tool that marks them wrongly. */
  private repeatable(t: McpTool): boolean {
    if (this.transport.era !== "modern") return true;
    const h = paramHeaders(t.inputSchema);
    if (h?.length) this.repeats.set(t.name, h);
    else this.repeats.delete(t.name);
    return !!h || !(this.transport instanceof HttpTransport);
  }

  /**
   * `session`: the Code session making the call, sent in `_meta` (`neuralgtr/sessionId`) so the server's own logs can
   * group a session's calls (docs/product/code.md#mcp-tools-in-code-mode). A random id, nothing about the user.
   */
  async callTool(name: string, args: Record<string, unknown>, signal: AbortSignal, session?: string): Promise<{ output: string; image?: string }> {
    return toolResult(await this.callRaw(name, args, signal, session));
  }

  /** The same, as the server answered: an app is given all of it (docs/product/code.md#mcp-apps). */
  callRaw(name: string, args: Record<string, unknown>, signal: AbortSignal, session?: string): Promise<unknown> {
    return this.callAsking("tools/call", { name, arguments: args, ...(session ? { _meta: { "neuralgtr/sessionId": session } } : {}) }, signal, this.repeats.get(name));
  }

  async listResources(signal: AbortSignal): Promise<McpResource[]> {
    const out: McpResource[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = (await this.call("resources/list", cursor ? { cursor } : {}, signal)) as { nextCursor?: unknown } | undefined;
      out.push(...parseResources(r));
      cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor || out.length >= 500) break;
    }
    return out.slice(0, 500);
  }

  async readResource(uri: string, signal: AbortSignal): Promise<{ output: string; image?: string }> {
    return resourceResult(await this.callAsking("resources/read", { uri }, signal));
  }

  /** A resource's parts as they were sent, for what isn't handed to the model as it is (a skill's file, an app's page). */
  async readContents(uri: string, signal: AbortSignal): Promise<McpContent[]> {
    const list = record(await this.callAsking("resources/read", { uri }, signal)).contents;
    return (Array.isArray(list) ? list : []).slice(0, 50).map((c): McpContent => {
      const o = record(c);
      return {
        uri: String(o.uri ?? "").slice(0, 2000),
        mimeType: String(o.mimeType ?? "").slice(0, 200),
        ...(typeof o.text === "string" ? { text: o.text } : {}),
        ...(typeof o.blob === "string" ? { blob: o.blob } : {}),
        meta: record(o._meta),
      };
    });
  }

  /** A request of one of the server's extensions (its skills), checked by the caller. */
  extension(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    return this.call(method, params, signal);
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
