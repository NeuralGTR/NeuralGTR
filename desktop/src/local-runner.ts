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

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createSocket } from "node:net";

import { spawn, type ChildProcess } from "./start.js";
import { FROM_API, KEEP, SLOT, dropKept, dropOthers, hasKept, keptName } from "./local-kept.js";
import { MessageStream, chatRequest, countFrom, errorFrom, messageFrom } from "./local-anthropic.js";
import { GATEWAY_PATHS, modalities, refusal, speechRequest, type LocalJob, type Runs } from "./local-jobs.js";
import { NONE, idle, loaded, loading, makeRoom, transition, working, type RunEvent, type Runs as RunStates } from "./local-run-machine.js";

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
  /** How strongly the engine's adapter is applied, set once it is up and before the model is ready. */
  adapterScale?: number;
  /** Where the engine may keep what it read of the app's instructions, and what tells this engine and model from others (local-kept.ts). */
  kept?: { dir: string; engine: string };
}

/** A custom model (docs/product/local-models.md#your-own-models): the model whose engine answers for it, and what it adds to a request. */
export interface Serves {
  runs: string;
  apply: (path: string, body: Record<string, unknown>) => Record<string, unknown>;
}

export interface RunnerOptions {
  /** Reads what starting a model takes; throws, in words, when it can't run. */
  launch: (id: string) => Promise<Launch>;
  /** The models the gateway lists, with the context each runs with. */
  models: () => { id: string; context: number | undefined; images?: boolean }[];
  /** Which engine runs a model and what it can do, which decide the paths it answers (local-jobs.ts). */
  kind: (id: string) => Runs;
  /** What a custom model runs on; null for a model of its own. Every id below is resolved with it. */
  custom?: (id: string) => Serves | null;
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
    /** The model can't do what a path asks. */
    cannot: (what: LocalJob | "responses") => string;
  };
}

interface Proc {
  child: ChildProcess;
  port: number;
  attempt: number;
  alias?: string;
  onCrash?: (log: string) => void;
  adapterScale?: number;
  kept?: Launch["kept"];
  /** While instructions are read to be kept, nothing else is asked of the engine: what is saved must be theirs alone. */
  hold?: Promise<void>;
  /** Ended by `stop`, not by itself. */
  stopped?: boolean;
  /** Stopped by itself before it was ready. */
  crashed?: boolean;
  log: string;
  ready: Promise<void>;
  exited: Promise<void>;
}

const MESSAGES = new Set(["/v1/messages", "/v1/messages/count_tokens"]);
const TRANSCRIBE = "/v1/audio/transcriptions";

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
  private runs: RunStates = NONE;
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

  /** The model whose engine answers for this one: itself, or a custom model's base. */
  private runsOn(id: string): string {
    return this.o.custom?.(id)?.runs ?? id;
  }

  /** "loading" or "ready", or null when the model isn't loaded. */
  state(asked: string): "loading" | "ready" | null {
    const id = this.runsOn(asked);
    return loaded(this.runs, id) ? "ready" : loading(this.runs, id) ? "loading" : null;
  }

  /** The gateway's address and key, for the app's own connections. */
  get gateway(): { url: string; key: string } | null {
    return this.address ? { url: `${this.address}/v1`, key: this.secret } : null;
  }

  private dispatch(e: RunEvent): void {
    const next = transition(this.runs, e);
    if (next === this.runs) return;
    const shown = (s: RunStates) => Object.entries(s).map(([id, r]) => `${id}:${r.status}`).join();
    const changed = shown(this.runs) !== shown(next);
    const wasWorking = working(this.runs);
    this.runs = next;
    if (working(next) !== wasWorking) this.o.working?.(!wasWorking);
    if (changed) this.o.changed();
  }

  /** Loads a model unless it is loaded, and answers once it can take requests. */
  async load(asked: string): Promise<void> {
    const id = this.runsOn(asked);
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
    const proc: Proc = { child, port, attempt, alias: launch.alias, onCrash: launch.onCrash, adapterScale: launch.adapterScale, kept: launch.kept, log: "", ready: Promise.resolve(), exited: Promise.resolve() };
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
      if (ok && proc.adapterScale !== undefined) await this.setAdapter(proc, proc.adapterScale);
      if (ok) return this.dispatch({ type: "ready", id, attempt: proc.attempt, at: Date.now() });
      await Promise.race([proc.exited, new Promise((r) => setTimeout(r, 250))]);
    }
    void this.stop(id);
    throw new Error(this.o.words.slow());
  }

  /** Its own strength for the adapter. Set on the engine, not in each request: not every format can say it. */
  private async setAdapter(proc: Proc, scale: number): Promise<void> {
    const res = await fetch(`http://127.0.0.1:${proc.port}/lora-adapters`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.secret}` },
      body: JSON.stringify([{ id: 0, scale }]),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    proc.stopped = true;
    proc.child.kill();
    throw new Error(this.o.words.stopped(`adapter: HTTP ${res.status}`));
  }

  /** Unloads a model, answering or not, and returns once its memory is free. */
  async stop(asked: string): Promise<void> {
    const id = this.runsOn(asked);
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
  async stopIfQuiet(asked: string): Promise<void> {
    const id = this.runsOn(asked);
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
      return json(200, { object: "list", data: this.o.models().map((m) => ({ id: m.id, object: "model", owned_by: "local", context_length: m.context, architecture: modalities(this.o.kind(m.id).jobs, !!m.images) })) });
    }
    const path = (req.url ?? "").split("?")[0];
    if (req.method !== "POST" || !GATEWAY_PATHS.includes(path)) return fail(404, "Not found.");
    let body: Buffer;
    let asked: Record<string, unknown>;
    let form: FormData | null = null;
    try {
      body = await readBody(req);
      if (path === TRANSCRIBE) {
        form = await new Response(new Uint8Array(body), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
        asked = { model: form.get("model") };
      } else asked = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
    } catch {
      return fail(400, path === TRANSCRIBE ? "The request isn't a form with an audio file, or is too large." : "The request isn't valid JSON, or is too large.");
    }
    const name = typeof asked?.model === "string" ? asked.model : "";
    if (!this.o.models().some((m) => m.id === name)) return fail(404, this.o.words.unknown());
    const kind = this.o.kind(name);
    const refused = refusal(path, kind);
    if (refused) return fail(400, this.o.words.cannot(refused));
    const custom = this.o.custom?.(name) ?? null;
    const id = custom?.runs ?? name;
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
    const model = proc.alias ?? name;
    const own = custom?.apply ?? ((_path, b) => b);
    const marked = !form && KEEP in asked;
    const keep = marked && asked[KEEP] === true && path === "/v1/chat/completions" && !custom && !req.headers[FROM_API] ? proc.kept : undefined;
    if (marked) {
      delete asked[KEEP];
      if (keep) asked.id_slot = SLOT;
      body = Buffer.from(JSON.stringify(asked));
    }
    while (proc.hold) await proc.hold;
    let free = () => {};
    let save: (() => Promise<void>) | null = null;
    if (keep) {
      proc.hold = new Promise((resolve) => {
        free = () => {
          proc.hold = undefined;
          free = () => {};
          resolve();
        };
      });
      const name = keptName(keep.engine, asked);
      if (!hasKept(keep.dir, name) || !(await this.slot(proc, "restore", name))) {
        dropKept(keep.dir, name);
        save = async () => {
          if (await this.slot(proc, "save", name)) dropOthers(keep.dir, name);
          else dropKept(keep.dir, name);
        };
      }
    }
    if (res.destroyed) {
      free();
      return done();
    }
    let type = "application/json";
    // The engine writes transcripts as JSON only; plain text is the other format every client can ask for.
    const plain = form?.get("response_format") === "text";
    if (form && plain) {
      form.set("response_format", "json");
      const again = new Response(form);
      type = again.headers.get("content-type")!;
      body = Buffer.from(await again.arrayBuffer());
    } else if (form) type = req.headers["content-type"]!;
    else if (path === "/v1/audio/speech") body = Buffer.from(JSON.stringify(speechRequest(asked, await this.voicesOf(proc))));
    if (translated) body = Buffer.from(JSON.stringify(own("/v1/chat/completions", chatRequest({ ...asked, model }, path.endsWith("/count_tokens")))));
    else if (!form && path !== "/v1/audio/speech" && (proc.alias || custom)) body = Buffer.from(JSON.stringify(own(path, { ...asked, model })));
    const up = request(
      {
        host: "127.0.0.1",
        port: proc.port,
        path: translated ? "/v1/chat/completions" : path,
        method: "POST",
        headers: { "content-type": type, "content-length": body.length, authorization: `Bearer ${this.secret}` },
      },
      (r) => {
        r.on("error", () => res.destroy());
        if (plain && r.statusCode === 200) return void plainText(r, res);
        if (translated) return void translate(r, res, name, path.endsWith("/count_tokens"));
        res.writeHead(r.statusCode ?? 502, { "content-type": r.headers["content-type"] ?? "application/json", "cache-control": "no-store" });
        if (!keep) return void r.pipe(res);
        // Saved before the page hears that it is read, so its next request can't be in the file.
        r.pipe(res, { end: false });
        r.on("end", () => {
          const saving = r.statusCode === 200 && save ? save() : Promise.resolve();
          save = null;
          void saving.finally(() => {
            free();
            res.end();
          });
        });
        r.on("close", () => r.complete || free());
      },
    );
    up.on("error", (e) => {
      free();
      fail(502, e.message);
    });
    // The reader went away (Stop, a closed chat): the engine stops writing too.
    res.on("close", () => {
      up.destroy();
      done();
    });
    up.end(body);
  }

  /** Has the engine save what it just read to a file, or take it back. False when it couldn't: it reads the text then. */
  private async slot(proc: Proc, action: "save" | "restore", filename: string): Promise<boolean> {
    return fetch(`http://127.0.0.1:${proc.port}/slots/${SLOT}?action=${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.secret}` },
      body: JSON.stringify({ filename }),
      signal: AbortSignal.timeout(60_000),
    }).then(
      (r) => r.ok,
      () => false,
    );
  }

  /** The voices a loaded model names, none when it has none of its own. */
  private async voicesOf(proc: Proc): Promise<string[]> {
    try {
      const res = await fetch(`http://127.0.0.1:${proc.port}/props`, { headers: { authorization: `Bearer ${this.secret}` }, signal: AbortSignal.timeout(5000) });
      const { voices } = (await res.json()) as { voices?: unknown };
      return Array.isArray(voices) ? voices.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  }

  /** The voices of a model, which is loaded to read them. */
  async voices(id: string): Promise<string[]> {
    return this.voicesOf(await this.claim(this.runsOn(id), false));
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

/** A transcript the engine answered as JSON, passed back as the text alone. */
async function plainText(r: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const { text } = JSON.parse((await readBody(r)).toString("utf8")) as { text?: unknown };
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end(typeof text === "string" ? text : "");
  } catch {
    res.destroy();
  }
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
