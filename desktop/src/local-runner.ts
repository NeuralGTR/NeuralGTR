/**
 * Loads and unloads local models, and passes requests to them (docs/product/local-models.md#loading-and-unloading). The
 * driver of local-run-machine.ts: it owns the engines' processes, the idle timer and the gateway, one loopback address
 * for every local model. A request there that names a model which isn't loaded loads it first, so chats, Code,
 * automations and a paired phone all work the same, and none of them has to start anything.
 *
 * The gateway answers only with the secret made at launch, which goes to the app's own window as the connection's key:
 * a web page, or another program on this computer, can't load models through it or read its answers. llama-server gets
 * the same secret, so it can't be reached around the gateway either.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createSocket } from "node:net";

import { MessageStream, chatRequest, countFrom, errorFrom, messageFrom } from "./local-anthropic.js";
import { NONE, idle, loaded, loading, makeRoom, transition, working, type RunEvent, type Runs } from "./local-run-machine.js";

/** How to start a model's engine on a port, and the memory it will take. */
export interface Launch {
  file: string;
  args: (port: number) => string[];
  env: Record<string, string>;
  /** Memory it needs and the most all loaded models may take together, bytes. */
  need: number;
  budget: number;
  /** The engine knows its one model by another name than the app's id (MLX). */
  alias?: string;
  /**
   * Started with an optional engine (docs/product/local-models.md#faster-gpu-engines): told when it stops before the model
   * is ready, so the next launch uses the bundled one; the request then loads it once more on that.
   */
  onCrash?: (log: string) => void;
}

export interface RunnerOptions {
  /** Reads what starting a model takes; throws, in words, when it can't run. */
  launch: (id: string) => Promise<Launch>;
  /** The models the gateway lists, with the context each runs with. */
  models: () => { id: string; context: number | undefined }[];
  /** Which engine runs a model (MLX's server answers fewer of the paths), and whether it is an embedding model. */
  engine: (id: string) => { engine: "llama" | "mlx"; embed: boolean };
  /** Unload a model after this long without a request, ms; 0 keeps it. */
  idleMs: () => number;
  changed: () => void;
  /** A model is loading or answering (true), or none is (false): told on each change. */
  working?: (on: boolean) => void;
  words: {
    busy: (ids: string[]) => string;
    stopped: (log: string) => string;
    slow: () => string;
    unknown: () => string;
    noResponses: () => string;
    embedOnly: () => string;
    noEmbeddings: () => string;
  };
}

interface Proc {
  child: ChildProcess;
  port: number;
  attempt: number;
  alias?: string;
  onCrash?: (log: string) => void;
  /** Ended by `stop`, not by itself. */
  stopped?: boolean;
  /** Stopped by itself before it was ready. */
  crashed?: boolean;
  log: string;
  ready: Promise<void>;
  exited: Promise<void>;
}

/**
 * What the gateway passes to a model's engine. The local API for other apps forwards the same list (local-api-rules.ts).
 */
export const GATEWAY_PATHS = ["/v1/chat/completions", "/v1/completions", "/v1/responses", "/v1/messages", "/v1/messages/count_tokens", "/v1/embeddings"];
const MESSAGES = new Set(["/v1/messages", "/v1/messages/count_tokens"]);

/**
 * Why a model can't answer a path, or null when it can. An embedding model (started with `--embeddings`) answers only
 * embeddings and no other model does; MLX's server speaks OpenAI's chat format only, so Anthropic-style requests are
 * translated for it (local-anthropic.ts) and the Responses API isn't offered.
 */
function refusal(path: string, m: { engine: "llama" | "mlx"; embed: boolean }): "embedOnly" | "noEmbeddings" | "noResponses" | null {
  if (m.embed) return path === "/v1/embeddings" ? null : "embedOnly";
  if (path === "/v1/embeddings") return "noEmbeddings";
  return m.engine === "mlx" && path === "/v1/responses" ? "noResponses" : null;
}

/** The paths a model answers, for the local API's model list (other apps pick a model that speaks their format). */
export const pathsFor = (m: { engine: "llama" | "mlx"; embed: boolean }) => GATEWAY_PATHS.filter((p) => refusal(p, m) === null);

/** A large model on a slow disk takes minutes to read. */
const LOAD_TIMEOUT = 300_000;
/** An engine that doesn't quit when told is ended. */
const KILL_AFTER = 5000;
/** A chat's request with its images; anything larger is refused. */
const MAX_BODY = 128 * 1024 * 1024;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createSocket();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (a && typeof a === "object" ? resolve(a.port) : reject(new Error("no port"))));
    });
  });
}

export class LocalRunner {
  private runs: Runs = NONE;
  private readonly procs = new Map<string, Proc>();
  private readonly o: RunnerOptions;
  private readonly secret = randomBytes(32).toString("base64url");
  private attempts = 0;
  private timer: NodeJS.Timeout | null = null;
  private server: Server | null = null;
  private address = "";
  /** Loads are decided one after another, so two at once can't both take the memory that is left. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(o: RunnerOptions) {
    this.o = o;
  }

  /** "loading" or "ready", or null when the model isn't loaded. */
  state(id: string): "loading" | "ready" | null {
    return loaded(this.runs, id) ? "ready" : loading(this.runs, id) ? "loading" : null;
  }

  /** The gateway's address and key, for the app's own connections. */
  get gateway(): { url: string; key: string } | null {
    return this.address ? { url: `${this.address}/v1`, key: this.secret } : null;
  }

  private dispatch(e: RunEvent): void {
    const next = transition(this.runs, e);
    if (next === this.runs) return;
    const shown = (s: Runs) => Object.entries(s).map(([id, r]) => `${id}:${r.status}`).join();
    const changed = shown(this.runs) !== shown(next);
    const wasWorking = working(this.runs);
    this.runs = next;
    if (working(next) !== wasWorking) this.o.working?.(!wasWorking);
    if (changed) this.o.changed();
  }

  /** Loads a model unless it is loaded, and answers once it can take requests. */
  async load(id: string): Promise<void> {
    if (!loaded(this.runs, id)) await this.claim(id, false);
  }

  /**
   * The loaded model's process; `counted` marks a request on it in the same step, so it can't be unloaded in between.
   * An optional engine that crashed while loading is tried once more on the bundled one (`retried`).
   */
  private async claim(id: string, counted: boolean, retried = false): Promise<Proc> {
    const mine = this.turn.then(async () => {
      const run = this.runs[id];
      if (run?.status === "stopping") await this.procs.get(id)?.exited;
      if (!this.procs.has(id)) await this.spawn(id);
      if (counted) this.dispatch({ type: "request", id, at: Date.now() });
      return this.procs.get(id)!;
    });
    this.turn = mine.catch(() => undefined);
    const proc = await mine;
    try {
      await proc.ready;
    } catch (e) {
      if (counted) this.dispatch({ type: "done", id, attempt: proc.attempt, at: Date.now() });
      if (proc.crashed && proc.onCrash && !retried) {
        proc.onCrash(proc.log);
        return this.claim(id, counted, true);
      }
      throw e;
    }
    return proc;
  }

  private async spawn(id: string): Promise<void> {
    const launch = await this.o.launch(id);
    const room = makeRoom(this.runs, launch.need, launch.budget);
    if (room.busy.length) throw new Error(this.o.words.busy(room.busy));
    await Promise.all(room.stop.map((other) => this.stop(other)));
    const port = await freePort();
    const attempt = ++this.attempts;
    this.dispatch({ type: "load", id, attempt, need: launch.need, at: Date.now() });
    const child = spawn(launch.file, launch.args(port), { env: { ...launch.env, LLAMA_API_KEY: this.secret }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const proc: Proc = { child, port, attempt, alias: launch.alias, onCrash: launch.onCrash, log: "", ready: Promise.resolve(), exited: Promise.resolve() };
    const onLog = (d: Buffer) => {
      proc.log = (proc.log + d.toString()).slice(-8000);
    };
    child.stdout?.on("data", onLog);
    child.stderr?.on("data", onLog);
    proc.exited = new Promise((resolve) => {
      const gone = () => {
        if (this.procs.get(id) === proc) this.procs.delete(id);
        this.dispatch({ type: "exited", id, attempt });
        resolve();
      };
      child.once("exit", gone);
      child.once("error", (e) => {
        onLog(Buffer.from(e.message));
        gone();
      });
    });
    this.procs.set(id, proc);
    proc.ready = this.waitReady(id, proc);
    // Awaited by whoever asked for the model; a load nobody waits for any more must not end the app.
    proc.ready.catch(() => undefined);
    this.watchIdle();
  }

  private async waitReady(id: string, proc: Proc): Promise<void> {
    const until = Date.now() + LOAD_TIMEOUT;
    while (Date.now() < until) {
      if (this.procs.get(id) !== proc || this.runs[id]?.status === "stopping") {
        proc.crashed = !proc.stopped;
        throw new Error(this.o.words.stopped(proc.log.trim().split("\n").slice(-3).join(" ")));
      }
      const ok = await fetch(`http://127.0.0.1:${proc.port}/health`, { signal: AbortSignal.timeout(5000) }).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) return this.dispatch({ type: "ready", id, attempt: proc.attempt, at: Date.now() });
      await Promise.race([proc.exited, new Promise((r) => setTimeout(r, 250))]);
    }
    void this.stop(id);
    throw new Error(this.o.words.slow());
  }

  /** Unloads a model, answering or not, and returns once its memory is free. */
  async stop(id: string): Promise<void> {
    const proc = this.procs.get(id);
    if (!proc) return;
    proc.stopped = true;
    this.dispatch({ type: "stop", id });
    proc.child.kill();
    const force = setTimeout(() => proc.child.kill("SIGKILL"), KILL_AFTER);
    await proc.exited;
    clearTimeout(force);
  }

  /** Unloads a model unless it is answering, for a changed setting to apply from the next request. */
  async stopIfQuiet(id: string): Promise<void> {
    const run = this.runs[id];
    if (run && run.status !== "stopping" && !run.active) await this.stop(id);
  }

  private watchIdle(): void {
    this.timer ??= setInterval(() => {
      for (const id of idle(this.runs, Date.now(), this.o.idleMs())) void this.stop(id);
      if (this.procs.size || !this.timer) return;
      clearInterval(this.timer);
      this.timer = null;
    }, 15_000);
    this.timer.unref();
  }

  // ---- The gateway ----

  async listen(): Promise<void> {
    if (this.server) return;
    const server = createServer((req, res) => void this.answer(req, res));
    this.server = server;
    // A reply can stay quiet for minutes while a model loads or reads a long prompt.
    server.requestTimeout = 0;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const a = server.address();
    if (a && typeof a === "object") this.address = `http://127.0.0.1:${a.port}`;
  }

  private allowed(req: IncomingMessage): boolean {
    const given = Buffer.from(/^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
    const expected = Buffer.from(this.secret);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const json = (status: number, body: unknown) => {
      if (res.headersSent) return void res.destroy();
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    // In the shape both kinds of client read: OpenAI's `error.message`, Anthropic's `type` and `error.type`.
    const fail = (status: number, message: string) => json(status, { type: "error", error: { type: status === 503 ? "overloaded_error" : status >= 500 ? "api_error" : "invalid_request_error", message } });
    if (!this.allowed(req)) return fail(403, "Not allowed.");
    if (req.method === "GET" && req.url === "/v1/models") {
      return json(200, { object: "list", data: this.o.models().map((m) => ({ id: m.id, object: "model", owned_by: "local", context_length: m.context })) });
    }
    const path = (req.url ?? "").split("?")[0];
    if (req.method !== "POST" || !GATEWAY_PATHS.includes(path)) return fail(404, "Not found.");
    let body: Buffer;
    let asked: { model?: unknown };
    try {
      body = await readBody(req);
      asked = JSON.parse(body.toString("utf8")) as { model?: unknown };
    } catch {
      return fail(400, "The request isn't valid JSON, or is too large.");
    }
    const id = typeof asked?.model === "string" ? asked.model : "";
    if (!this.o.models().some((m) => m.id === id)) return fail(404, this.o.words.unknown());
    const kind = this.o.engine(id);
    const refused = refusal(path, kind);
    if (refused) return fail(400, this.o.words[refused]());
    const translated = kind.engine === "mlx" && MESSAGES.has(path);
    let proc: Proc;
    try {
      proc = await this.claim(id, true);
    } catch (e) {
      return fail(503, e instanceof Error ? e.message : String(e));
    }
    const { attempt } = proc;
    let open = true;
    const done = () => {
      if (open) this.dispatch({ type: "done", id, attempt, at: Date.now() });
      open = false;
    };
    // Stopped while the model was loading: nothing left to answer.
    if (res.destroyed) return done();
    // MLX's server treats any other name as a model to fetch.
    const model = proc.alias ?? id;
    const sent = translated ? Buffer.from(JSON.stringify(chatRequest({ ...asked, model }, path.endsWith("/count_tokens")))) : proc.alias ? Buffer.from(JSON.stringify({ ...asked, model })) : body;
    const up = request(
      {
        host: "127.0.0.1",
        port: proc.port,
        path: translated ? "/v1/chat/completions" : path,
        method: "POST",
        headers: { "content-type": "application/json", "content-length": sent.length, authorization: `Bearer ${this.secret}` },
      },
      (r) => {
        r.on("error", () => res.destroy());
        if (translated) return void translate(r, res, id, path.endsWith("/count_tokens"));
        res.writeHead(r.statusCode ?? 502, { "content-type": r.headers["content-type"] ?? "application/json", "cache-control": "no-store" });
        r.pipe(res);
      },
    );
    up.on("error", (e) => fail(502, e.message));
    // The reader went away (Stop, a closed chat): the engine stops writing too.
    res.on("close", () => {
      up.destroy();
      done();
    });
    up.end(sent);
  }

  /** Ends every engine and the gateway, when the app quits. */
  close(): void {
    for (const p of this.procs.values()) p.child.kill();
    if (this.timer) clearInterval(this.timer);
    this.server?.close();
    this.server?.closeAllConnections();
  }
}

/**
 * The engine's OpenAI-style answer to a translated Anthropic-style request, passed back in Anthropic's format: a
 * stream event by event as it comes, anything else once whole.
 */
async function translate(r: IncomingMessage, res: ServerResponse, model: string, count: boolean): Promise<void> {
  const status = r.statusCode ?? 502;
  const head = (code: number, type: string) => res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  if (status < 300 && /event-stream/.test(r.headers["content-type"] ?? "")) {
    head(200, "text/event-stream");
    const stream = new MessageStream(model);
    r.setEncoding("utf8");
    r.on("data", (text: string) => res.write(stream.push(text)));
    r.on("end", () => res.end(stream.end()));
    return;
  }
  let text: string;
  try {
    text = (await readBody(r)).toString("utf8");
  } catch {
    return void res.destroy();
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // an engine that didn't answer in JSON: an error below
  }
  const ok = status < 300 && parsed !== null;
  head(ok ? 200 : status < 300 ? 502 : status, "application/json");
  res.end(JSON.stringify(ok ? (count ? countFrom(parsed) : messageFrom(parsed, model)) : errorFrom(status, text)));
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new Error("too large");
    parts.push(part);
  }
  return Buffer.concat(parts);
}
