/**
 * The local API for other apps (docs/product/local-models.md#a-local-api-for-other-apps): on by default. The
 * local models answer OpenAI-compatible and Anthropic-style requests at 127.0.0.1:<port> with a key the app shows, so
 * editors and other coding tools can use them. A request that names a model loads it, as a chat's does.
 *
 * This is the driver of local-api-rules.ts's machine: it owns the listening socket and passes each allowed request to
 * the gateway (local-runner.ts) with the gateway's own key, never the caller's. The rules for who may call are there.
 */

import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { OFF, check, corsHeaders, modelList, transition, type ApiEvent, type ApiModel, type ApiSettings, type ApiState } from "./local-api-rules.js";
import { FROM_API } from "./local-kept.js";

export interface LocalApiOptions {
  gateway: () => { url: string; key: string } | null;
  models: () => ApiModel[];
  changed: () => void;
  words: { notAllowed: (reason: string) => string; down: () => string };
}

const header = (req: IncomingMessage, name: string) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

export class LocalApi {
  private state: ApiState = OFF;
  private settings: ApiSettings | null = null;
  private server: Server | null = null;
  private attempts = 0;
  private readonly o: LocalApiOptions;

  constructor(o: LocalApiOptions) {
    this.o = o;
  }

  get status(): ApiState {
    return this.state;
  }

  private dispatch(e: ApiEvent): void {
    const next = transition(this.state, e);
    if (next === this.state) return;
    this.state = next;
    this.o.changed();
  }

  /** Listens, stops or moves to another port so the server matches the settings; a changed key applies at once. */
  async apply(s: ApiSettings): Promise<void> {
    const port = this.state.status === "off" ? null : this.state.port;
    const host = this.settings?.host;
    this.settings = s;
    if (s.on && port === s.port && s.host === host && this.state.status !== "failed") return;
    await this.close();
    if (!s.on) return;
    const attempt = ++this.attempts;
    this.dispatch({ type: "start", attempt, port: s.port });
    const server = createServer((req, res) => void this.answer(req, res));
    // A reply can stay quiet for minutes while a model loads or reads a long prompt.
    server.requestTimeout = 0;
    this.server = server;
    await new Promise<void>((resolve) => {
      server.once("error", (e: NodeJS.ErrnoException) => {
        this.dispatch({ type: "failed", attempt, code: e.code, detail: e.message });
        if (this.server === server) this.server = null;
        resolve();
      });
      server.listen(s.port, s.host ?? "127.0.0.1", () => {
        this.dispatch({ type: "listening", attempt });
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.dispatch({ type: "stop" });
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const s = this.settings;
    const send = (status: number, body: unknown, cors: string | null) => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...corsHeaders(cors) });
      res.end(JSON.stringify(body));
    };
    // Errors in the shape both kinds of client read: OpenAI's `error.message`, Anthropic's `type` and `error.type`.
    const fail = (status: number, message: string, cors: string | null) => send(status, { type: "error", error: { type: status === 401 ? "authentication_error" : "invalid_request_error", message } }, cors);
    if (!s?.on) return fail(503, this.o.words.down(), null);
    const v = check(
      { method: req.method ?? "", url: req.url ?? "", host: header(req, "host"), origin: header(req, "origin"), authorization: header(req, "authorization"), apiKey: header(req, "x-api-key") },
      s,
    );
    if (!v.ok) return fail(v.status, this.o.words.notAllowed(v.reason), v.cors);
    if (v.route === "preflight") {
      res.writeHead(204, corsHeaders(v.cors));
      return void res.end();
    }
    if (v.route === "models") return send(200, modelList(this.o.models(), header(req, "anthropic-version") !== undefined), v.cors);
    const gateway = this.o.gateway();
    if (!gateway) return fail(503, this.o.words.down(), v.cors);
    const target = new URL(`${gateway.url.replace(/\/v1$/, "")}${v.path}`);
    // Only what the engine needs goes on: the caller's key and cookies stay here.
    const up = request(
      {
        host: target.hostname,
        port: target.port,
        path: target.pathname,
        method: "POST",
        headers: { "content-type": header(req, "content-type") ?? "application/json", [FROM_API]: "1", authorization: `Bearer ${gateway.key}`, ...(req.headers["content-length"] ? { "content-length": req.headers["content-length"] } : {}) },
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, { "content-type": r.headers["content-type"] ?? "application/json", "cache-control": "no-store", ...corsHeaders(v.cors) });
        r.on("error", () => res.destroy());
        r.pipe(res);
      },
    );
    up.on("error", (e) => fail(502, e.message, v.cors));
    // The caller went away: the engine stops writing too, and the gateway counts the request as done.
    res.on("close", () => up.destroy());
    req.pipe(up);
  }
}
