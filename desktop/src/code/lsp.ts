/**
 * Language-server diagnostics after the agent's edits (docs/product/code.md#diagnostics-after-edits): when a file
 * tool writes a file, the project's language server for it checks the file and its errors and warnings are added to
 * the tool result, so the agent sees a type error right away instead of at the next build. Like the formatters
 * (format.ts), a server only runs where it is installed (the project's own first), in the same sandbox as the agent's
 * commands, without network. One server per project and language stays running between edits and stops after 10
 * idle minutes or when the app quits.
 *
 * Plain Node: the main process and `ngtr` both use it (run-tool.ts).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { NOT_FORMATTED } from "@/lib/agent/tools";

import { clip, commandEnv } from "./rules.js";
import { commandPolicy, outsideAlone, sandboxArgv, sandboxed, type Project } from "./tools.js";

export interface ServerSpec {
  /** Shown in notes, and the pool's key with the project. */
  name: string;
  program: string;
  args: string[];
  /** The LSP language id of the files it checks. */
  languageId: (ext: string) => string;
}

const TS_EXT = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const C_EXT = new Set([".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh"]);

/** A program in the project's own install folders, then on the commands' PATH (commandEnv), or null. */
function findProgram(root: string, name: string, local: string[] = []): string | null {
  const win = process.platform === "win32";
  const names = win ? [`${name}.cmd`, `${name}.exe`, name] : [name];
  for (const dir of local) for (const n of names) if (existsSync(path.join(root, dir, n))) return path.join(root, dir, n);
  for (const dir of (commandEnv(process.env, root).PATH ?? "").split(path.delimiter)) {
    for (const n of names) if (dir && existsSync(path.join(dir, n))) return path.join(dir, n);
  }
  return null;
}

/**
 * The language server for a file, or null. TypeScript and JavaScript only in a project with a package.json or
 * tsconfig (typescript-language-server needs the project's TypeScript); Python with Pyright, basedpyright or
 * python-lsp-server; Rust in a Cargo project; Go in a Go module; C and C++ with clangd.
 */
export function pickLanguageServer(root: string, rel: string): ServerSpec | null {
  const ext = path.extname(rel).toLowerCase();
  const has = (f: string) => existsSync(path.join(root, f));
  const spec = (name: string, program: string | null, args: string[], languageId: (e: string) => string): ServerSpec | null =>
    program ? { name, program, args, languageId } : null;
  if (TS_EXT.has(ext)) {
    if (!has("package.json") && !has("tsconfig.json") && !has("jsconfig.json")) return null;
    const lang = (e: string) => ({ ".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "typescriptreact", ".jsx": "javascriptreact" })[e] ?? "javascript";
    return spec("typescript-language-server", findProgram(root, "typescript-language-server", ["node_modules/.bin"]), ["--stdio"], lang);
  }
  if (ext === ".py" || ext === ".pyi") {
    const venv = process.platform === "win32" ? [".venv/Scripts", "venv/Scripts"] : [".venv/bin", "venv/bin"];
    for (const [name, args] of [["basedpyright-langserver", ["--stdio"]], ["pyright-langserver", ["--stdio"]], ["pylsp", []]] as const) {
      const program = findProgram(root, name, ["node_modules/.bin", ...venv]);
      if (program) return { name, program, args: [...args], languageId: () => "python" };
    }
    return null;
  }
  if (ext === ".rs") return has("Cargo.toml") ? spec("rust-analyzer", findProgram(root, "rust-analyzer"), [], () => "rust") : null;
  if (ext === ".go") return has("go.mod") ? spec("gopls", findProgram(root, "gopls"), [], () => "go") : null;
  if (C_EXT.has(ext)) return spec("clangd", findProgram(root, "clangd"), [], (e) => (e === ".c" ? "c" : "cpp"));
  return null;
}

// ---- JSON-RPC framing (Content-Length headers) ----

export const encodeMessage = (msg: unknown): Buffer => {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]);
};

/** Splits a server's output stream into messages; chunks may cut anywhere. */
export class Framer {
  private buf = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out: unknown[] = [];
    for (;;) {
      const end = this.buf.indexOf("\r\n\r\n");
      if (end < 0) break;
      const length = Number(/content-length:\s*(\d+)/i.exec(this.buf.subarray(0, end).toString("ascii"))?.[1]);
      if (!Number.isFinite(length)) {
        this.buf = this.buf.subarray(end + 4); // a header block without a length: skip it
        continue;
      }
      if (this.buf.length < end + 4 + length) break;
      const body = this.buf.subarray(end + 4, end + 4 + length).toString("utf8");
      this.buf = this.buf.subarray(end + 4 + length);
      try {
        out.push(JSON.parse(body));
      } catch {
        // not JSON: dropped
      }
    }
    // A server writing garbage without headers mustn't grow this forever.
    if (this.buf.length > 64 * 1024 * 1024) this.buf = Buffer.alloc(0);
    return out;
  }
}

// ---- What the agent is told ----

export interface Diagnostic {
  range: { start: { line: number; character: number } };
  severity?: number;
  message: string;
  code?: string | number;
  source?: string;
}

const MAX_SHOWN = 20;

/**
 * The note for a file's diagnostics, or null when it has no errors or warnings (a clean edit adds nothing). Errors
 * first; information and hints are left out.
 */
export function diagnosticsNote(server: string, rel: string, diags: readonly Diagnostic[]): string | null {
  const shown = diags.filter((d) => d.severity === 1 || d.severity === 2 || d.severity === undefined).sort((a, b) => (a.severity ?? 1) - (b.severity ?? 1) || a.range.start.line - b.range.start.line);
  if (!shown.length) return null;
  const errors = shown.filter((d) => (d.severity ?? 1) === 1).length;
  const warnings = shown.length - errors;
  const count = [errors && `${errors} error${errors === 1 ? "" : "s"}`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
  const lines = shown.slice(0, MAX_SHOWN).map((d) => {
    const where = `${d.range.start.line + 1}:${d.range.start.character + 1}`;
    const code = d.code !== undefined && d.code !== "" ? ` (${d.code})` : "";
    return `  ${where} ${(d.severity ?? 1) === 1 ? "error" : "warning"}: ${clip(d.message.replace(/\s+/g, " ").trim(), 300)}${code}`;
  });
  const more = shown.length > MAX_SHOWN ? `\n  … ${shown.length - MAX_SHOWN} more` : "";
  return `[${server}: ${count} in ${rel}\n${lines.join("\n")}${more}]`;
}

// ---- A server's lifecycle (desktop/AGENTS.md#lifecycles) ----

export type LspState = { status: "starting" } | { status: "ready"; pull: boolean } | { status: "failed"; error: string } | { status: "stopped" };
export type LspEvent = { type: "initialized"; pull: boolean } | { type: "exited"; error: string } | { type: "stop" };

export function transition(s: LspState, e: LspEvent): LspState {
  if (s.status === "stopped") return s;
  switch (e.type) {
    case "initialized":
      return s.status === "starting" ? { status: "ready", pull: e.pull } : s;
    case "exited":
      return s.status === "failed" ? s : { status: "failed", error: e.error };
    case "stop":
      return { status: "stopped" };
  }
}

/** Whether a check may go to the server now. */
export const usable = (s: LspState) => s.status === "ready";

// ---- The client ----

const IDLE_MS = 10 * 60_000;
/** The first check waits for the server to load the project; later ones are quick. */
const FIRST_WAIT_MS = 20_000;
const WAIT_MS = 6_000;

class Client {
  state: LspState = { status: "starting" };
  private proc: ChildProcess;
  private framer = new Framer();
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private versions = new Map<string, number>();
  private published = new Map<string, { version?: number; diagnostics: Diagnostic[]; at: number }>();
  private waiters = new Set<() => void>();
  private idle: NodeJS.Timeout | null = null;
  private stderr = "";
  readonly ready: Promise<void>;
  checked = false;

  constructor(
    readonly spec: ServerSpec,
    root: string,
    cmd: string,
    args: string[],
    env: Record<string, string>,
  ) {
    this.proc = spawn(cmd, args, { cwd: root, env, stdio: ["pipe", "pipe", "pipe"], shell: process.platform === "win32" && /\.cmd$/i.test(cmd) });
    // Never what keeps `ngtr` running: the servers end with it (their stdin closes, and the exit handler below).
    this.proc.unref();
    for (const s of [this.proc.stdin, this.proc.stdout, this.proc.stderr]) (s as { unref?: () => void } | null)?.unref?.();
    this.proc.stdout?.on("data", (c: Buffer) => this.framer.push(c).forEach((m) => this.receive(m as Record<string, unknown>)));
    this.proc.stderr?.on("data", (c: Buffer) => (this.stderr = (this.stderr + c.toString("utf8")).slice(-2000)));
    const exited = (why: string) => {
      this.dispatch({ type: "exited", error: why });
      for (const p of this.pending.values()) p.reject(new Error(why));
      this.pending.clear();
      this.wake();
    };
    this.proc.on("error", (e) => exited(e.message));
    this.proc.on("exit", (code) => exited(`it exited${code === null ? "" : ` with code ${code}`}${this.stderr.trim() ? `: ${clip(this.stderr.trim(), 300)}` : ""}`));
    const uri = pathToFileURL(root).href;
    this.ready = this.request(
      "initialize",
      {
        processId: process.pid,
        rootUri: uri,
        rootPath: root,
        workspaceFolders: [{ uri, name: path.basename(root) }],
        capabilities: {
          textDocument: { synchronization: { dynamicRegistration: false }, publishDiagnostics: { versionSupport: true }, diagnostic: { dynamicRegistration: false } },
          workspace: { configuration: true, workspaceFolders: true },
          window: { workDoneProgress: false },
        },
      },
      FIRST_WAIT_MS,
    ).then((r) => {
      this.notify("initialized", {});
      const caps = ((r as { capabilities?: Record<string, unknown> })?.capabilities ?? {}) as Record<string, unknown>;
      this.dispatch({ type: "initialized", pull: !!caps.diagnosticProvider });
    });
    this.ready.catch((e: unknown) => {
      this.dispatch({ type: "exited", error: e instanceof Error ? e.message : String(e) });
      this.kill();
    });
    this.touch();
  }

  private dispatch(e: LspEvent) {
    this.state = transition(this.state, e);
  }

  private send(msg: Record<string, unknown>) {
    if (this.proc.stdin?.writable) this.proc.stdin.write(encodeMessage({ jsonrpc: "2.0", ...msg }));
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`no answer to ${method} within ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.send({ id, method, params });
    });
  }

  private notify(method: string, params: unknown) {
    this.send({ method, params });
  }

  private receive(m: Record<string, unknown>) {
    if (typeof m.id === "number" && !m.method) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p?.reject(new Error(String((m.error as { message?: string }).message ?? "error")));
      else p?.resolve(m.result);
      return;
    }
    // A request from the server (configuration, registrations, progress): answered with an empty result.
    if (m.id !== undefined && typeof m.method === "string") {
      const items = (m.params as { items?: unknown[] } | undefined)?.items;
      this.send({ id: m.id, result: m.method === "workspace/configuration" ? (items ?? []).map(() => null) : null });
      return;
    }
    if (m.method === "textDocument/publishDiagnostics") {
      const p = m.params as { uri: string; version?: number; diagnostics: Diagnostic[] };
      this.published.set(p.uri, { version: p.version, diagnostics: Array.isArray(p.diagnostics) ? p.diagnostics : [], at: Date.now() });
      this.wake();
    }
  }

  private wake() {
    for (const w of this.waiters) w();
    this.waiters.clear();
  }

  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref?.();
  }

  /** The file's diagnostics after its new text, or null when the server didn't answer in time. */
  async check(file: string, signal: AbortSignal): Promise<Diagnostic[] | null> {
    this.touch();
    await this.ready;
    if (!usable(this.state)) return null;
    const uri = pathToFileURL(file).href;
    const text = await readFile(file, "utf8");
    const version = (this.versions.get(uri) ?? 0) + 1;
    this.versions.set(uri, version);
    const since = Date.now();
    if (version === 1) this.notify("textDocument/didOpen", { textDocument: { uri, languageId: this.spec.languageId(path.extname(file).toLowerCase()), version, text } });
    else this.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
    const wait = this.checked ? WAIT_MS : FIRST_WAIT_MS;
    this.checked = true;
    if (this.state.status === "ready" && this.state.pull) {
      const r = (await this.request("textDocument/diagnostic", { textDocument: { uri } }, wait).catch(() => null)) as { items?: Diagnostic[] } | null;
      if (r && Array.isArray(r.items)) return r.items;
    }
    // Pushed diagnostics: the first set for this version (or, from a server that doesn't say, sent after the change).
    const fresh = () => {
      const p = this.published.get(uri);
      return p && (p.version === undefined ? p.at >= since : p.version >= version) ? p.diagnostics : null;
    };
    const deadline = Date.now() + wait;
    while (!signal.aborted && Date.now() < deadline && usable(this.state)) {
      const got = fresh();
      if (got) {
        // Servers often send a quick syntax pass, then the type check: give the second one a moment.
        await new Promise((r) => setTimeout(r, 400));
        return fresh() ?? got;
      }
      await new Promise<void>((r) => {
        const t = setTimeout(r, Math.max(0, deadline - Date.now()));
        this.waiters.add(() => (clearTimeout(t), r()));
      });
    }
    return fresh();
  }

  kill() {
    if (this.idle) clearTimeout(this.idle);
    if (this.proc.exitCode === null) this.proc.kill();
  }

  stop() {
    if (this.state.status === "ready") {
      this.request("shutdown", null, 2000)
        .then(() => this.notify("exit", null))
        .catch(() => undefined)
        .finally(() => setTimeout(() => this.kill(), 500).unref?.());
    } else this.kill();
    this.dispatch({ type: "stop" });
    for (const [k, c] of pool) if (c === this) pool.delete(k);
  }
}

const pool = new Map<string, Client>();
/** Servers that failed to start, by pool key, with when: told once, tried again after a while. */
const failed = new Map<string, number>();
const RETRY_MS = 5 * 60_000;

/**
 * Checks a file the agent just wrote with the project's language server. Returns a note for the tool result (the
 * errors and warnings, or once, why the server couldn't start), or null when nothing applies or the file is clean.
 * Never throws: the edit stands either way.
 */
export async function diagnoseFile(p: Project & { id?: string }, rel: string, signal: AbortSignal): Promise<string | null> {
  const spec = pickLanguageServer(p.root, rel);
  if (!spec) return null;
  // It is the project's own program, and some run the project's code (a Rust crate's build script).
  if (outsideAlone(p)) return `[${spec.name} didn't check this file: ${NOT_FORMATTED}]`;
  const key = `${p.id ?? p.root}\u0000${spec.name}`;
  const failedAt = failed.get(key);
  if (failedAt && Date.now() - failedAt < RETRY_MS) return null;
  try {
    const root = await realpath(p.root);
    let client = pool.get(key);
    if (client && !(client.state.status === "starting" || client.state.status === "ready")) {
      pool.delete(key);
      client = undefined;
    }
    if (!client) {
      const env = commandEnv(process.env, root);
      // Like the formatters: no network, the project's sandbox when it is on.
      const [cmd, args] = sandboxed(p) ? sandboxArgv(await commandPolicy(p, root, false), [spec.program, ...spec.args]) : [spec.program, spec.args];
      client = new Client(spec, root, cmd, args, env);
      pool.set(key, client);
    }
    const diags = await client.check(path.join(root, rel), signal);
    if (diags === null) return client.state.status === "failed" ? startFailed(key, spec, client.state.error) : null;
    return diagnosticsNote(spec.name, rel, diags);
  } catch (e) {
    return startFailed(key, spec, e instanceof Error ? e.message : String(e));
  }
}

function startFailed(key: string, spec: ServerSpec, why: string): string {
  failed.set(key, Date.now());
  pool.get(key)?.stop();
  return `[${spec.name} didn't check this file: ${clip(why, 300)}. Diagnostics are off for it for a few minutes.]`;
}

/** Stops a project's language servers (its sandbox was turned on or off), or every one (the app quits). */
export function stopLanguageServers(projectId?: string): void {
  // Another folder of a project has its own, under an id that begins with the project's (run-tool.ts).
  for (const [k, c] of [...pool]) {
    if (projectId && !k.startsWith(`${projectId}\u0000`)) continue;
    pool.delete(k);
    c.stop();
  }
}

// On exit only synchronous work runs: kill whatever is left.
process.once("exit", () => {
  for (const c of pool.values()) c.kill();
});
