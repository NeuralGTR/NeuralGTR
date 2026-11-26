/**
 * `ngtr`: NeuralGTR Code in a terminal (docs/product/desktop.md#ngtr). It runs the same agent host as the app
 * (web/src/lib/agent/host.ts) in this process, with the same tools and sandbox (src/code/local-calls.ts), in the
 * folder it was started in. Model requests go to a NeuralGTR server (`--server`, by default the local dev server).
 *
 *   ngtr                      talk to the agent in this folder
 *   ngtr -p "fix the tests"   one task, the reply on stdout, then exit
 *   ngtr host                 agent-protocol/v1 over stdio, one JSON message per line (for the SDK)
 *
 * Bundled by scripts/build-cli.mjs into build/cli/ngtr.cjs.
 */

import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

import { fetchModels, streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { describeAttachments, imageDescriber } from "@/lib/chat/image-describe";
import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { createHost } from "@/lib/agent/host";
import { newId, type AgentItem } from "@/lib/agent/loop";
import { fileStore } from "@/lib/agent/node/file-store";
import { applyEvent, type Approval, type CodeSession, type RunContext } from "@/lib/agent/protocol";
import type { Mode } from "@/lib/agent/tools";
import { serveHost } from "@/lib/agent/wire";
import { runWebTool } from "@/lib/tools/web-tools";

import { localCalls, localProject } from "../src/code/local-calls.js";
import { sandboxAvailable, useSandboxHelper } from "../src/code/tools.js";

import { runTui } from "./tui-app.js";

const HELP = `ngtr: NeuralGTR Code in your terminal

Usage:
  ngtr [options] [task]        talk to the agent in this folder (task: the first message)
  ngtr -p <task> [options]     do one task, print the reply, exit (1 if it failed)
  ngtr host [options]          serve agent-protocol/v1 over stdio, one JSON message per line

Options:
  --server <url>   NeuralGTR server for model requests (NGTR_SERVER, default http://127.0.0.1:3000)
  --model <id>     model to use (NGTR_MODEL, default the server's first)
  --mode <mode>    ask | auto-edit | full-auto | plan (default ask)
  --no-input       never ask: a call that needs approval is denied
  --sandbox        run commands in the sandbox (macOS; default: as you)
  -c, --continue   go on with the last session in this folder
  --dir <path>     the project folder (default: the current folder)
  --plain          line by line instead of the full-screen interface
  -h, --help       this text`;

const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];

interface Options {
  command: "chat" | "print" | "host";
  task: string;
  server: string;
  model: string | null;
  mode: Mode;
  input: boolean;
  sandbox: boolean;
  resume: boolean;
  dir: string;
  plain: boolean;
}

function fail(text: string): never {
  process.stderr.write(`ngtr: ${text}\n`);
  process.exit(2);
}

function parseArgs(argv: string[]): Options {
  const o: Options = {
    command: "chat",
    task: "",
    server: process.env.NGTR_SERVER || "http://127.0.0.1:3000",
    model: process.env.NGTR_MODEL || null,
    mode: "ask",
    input: true,
    sandbox: false,
    resume: false,
    dir: process.cwd(),
    plain: false,
  };
  const rest: string[] = [];
  const value = (i: number, flag: string) => argv[i + 1] ?? fail(`${flag} needs a value.`);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      process.stdout.write(`${HELP}\n`);
      process.exit(0);
    } else if (a === "-p" || a === "--print") {
      o.command = "print";
      o.task = value(i++, a);
    } else if (a === "--server") o.server = value(i++, a);
    else if (a === "--model") o.model = value(i++, a);
    else if (a === "--mode") {
      const m = value(i++, a) as Mode;
      if (!MODES.includes(m)) fail(`--mode is one of ${MODES.join(", ")}.`);
      o.mode = m;
    } else if (a === "--no-input") o.input = false;
    else if (a === "--sandbox") {
      if (!sandboxAvailable()) fail("--sandbox needs macOS, Linux with bubblewrap (bwrap) installed and allowed to run, or Windows with ngtr-sandbox.exe beside ngtr; this system has no command sandbox.");
      o.sandbox = true;
    }
    else if (a === "-c" || a === "--continue") o.resume = true;
    else if (a === "--dir") o.dir = value(i++, a);
    else if (a === "--plain") o.plain = true;
    else if (a.startsWith("-")) fail(`Unknown option ${a}. See ngtr --help.`);
    else rest.push(a);
  }
  if (rest[0] === "host" && o.command === "chat") {
    o.command = "host";
    rest.shift();
  }
  if (o.command === "chat") o.task = rest.join(" ");
  // Without a terminal on stdin there is no one to ask.
  if (o.command !== "chat" || !process.stdin.isTTY) o.input = o.input && o.command === "chat" && !!process.stdin.isTTY;
  try {
    const u = new URL(o.server);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
  } catch {
    fail(`--server must be an http(s) URL, not ${o.server}.`);
  }
  return o;
}

/** Where ngtr keeps its own state (sessions, checkpoints): apart from the app's, and never in the project. */
function stateDir(): string {
  if (process.env.NGTR_HOME) return process.env.NGTR_HOME;
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "NeuralGTR", "ngtr");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "NeuralGTR", "ngtr");
  return path.join(process.env.XDG_STATE_HOME ?? path.join(os.homedir(), ".local", "state"), "neuralgtr");
}

async function main(): Promise<void> {
  // On Windows the command sandbox is ngtr-sandbox.exe beside this script (docs/product/desktop.md#the-sandbox-on-windows).
  const here = path.dirname(process.argv[1] ?? ".");
  useSandboxHelper([path.join(here, "ngtr-sandbox.exe"), path.join(here, "..", "bin", "ngtr-sandbox.exe")].find((f) => existsSync(f)) ?? path.join(here, "ngtr-sandbox.exe"));
  const o = parseArgs(process.argv.slice(2));
  const project = (() => {
    try {
      return { ...localProject(o.dir), ...(o.sandbox ? { sandbox: true } : {}) };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  })();
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  // The host's request code uses the app's own paths ("/api/chat"): they go to the server. Other URLs go as they are.
  const origin = new URL(o.server).origin;
  const send = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => send(typeof input === "string" && input.startsWith("/") ? `${origin}${input}` : input, init);

  const rules: Record<string, string[]> = {};
  const host = createHost({
    call: localCalls(project, dir) as <T>(channel: string, arg?: unknown) => Promise<T>,
    complete: streamCompletion,
    webTool: runWebTool,
    describe: describeAttachments,
    // One session in one folder, with no app to make worktrees: no helper sessions or project board.
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, team: false }),
    skillsOff: () => new Set(),
    // "Always" lasts for this run only: ngtr doesn't write the app's saved approvals.
    rules: { read: (id, kind) => rules[`${id}:${kind}`] ?? [], write: (id, kind, list) => void (rules[`${id}:${kind}`] = [...list]) },
    store: fileStore(path.join(dir, "sessions")),
  });

  if (o.command === "host") {
    // Each line is one message; replies and events go out the same way. Logs go to stderr, never stdout.
    const conn = serveHost(host, (m) => process.stdout.write(`${JSON.stringify(m)}\n`));
    const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    lines.on("line", (line) => line.trim() && conn.receive(line));
    // When the client closes stdin, what is in flight still answers; ngtr ends once nothing is left. A client that
    // went away entirely (a broken pipe) ends it at once.
    process.stdout.on("error", () => process.exit(0));
    return;
  }

  let models: ModelInfo[];
  try {
    models = await fetchModels();
  } catch (e) {
    return fail(`Couldn't reach ${origin} (${e instanceof Error ? e.message : String(e)}). Start the web app (cd web && npm run dev) or pass --server.`);
  }
  const model = o.model ?? models[0]?.id;
  if (!model) return fail(`${origin} offers no models.`);
  const info = models.find((m) => m.id === model);
  const ctx: RunContext = {
    project: { ...project, addedAt: 0 },
    model,
    modelInfo: info,
    describer: imageDescriber(models, model),
    contextTokens: info?.context_length ?? 32_768,
    sandbox: o.sandbox,
    platform: process.platform,
  };

  await host.load();
  let view = host.snapshot();
  const last = o.resume ? Object.values(view.sessions).filter((s) => s.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt)[0] : undefined;
  const session: CodeSession = last ?? { id: newId(), projectId: project.id, title: "New session", createdAt: Date.now(), updatedAt: Date.now(), items: [], todos: [], mode: o.mode, model };

  // The full-screen interface, in a terminal that can show it (a pipe or a dumb terminal gets the plain one).
  if (o.command === "chat" && !o.plain && o.input && process.stdout.isTTY && process.env.TERM !== "dumb") {
    if (!last) await host.handle({ type: "session.create", session });
    else if (last.mode !== o.mode) await host.handle({ type: "session.set", id: last.id, set: { mode: o.mode } });
    await runTui({ host, view: host.snapshot(), session, ctx, project: project.name, mode: o.mode, task: o.task });
    // The last save is 600 ms behind (host.ts); then nothing keeps the process alive.
    setTimeout(() => process.exit(0), 800);
    return;
  }

  const out = o.command === "print" ? process.stdout : process.stderr;
  const rl = o.input ? readline.createInterface({ input: process.stdin, output: process.stderr }) : null;
  const printer = itemPrinter(o.command === "print", last?.items ?? []);
  let asking = false;

  host.subscribe((ev) => {
    view = applyEvent(view, ev);
    const s = view.sessions[session.id];
    if (!s) return;
    printer(s.items);
    const pending = view.running[session.id]?.pending;
    if (pending && !asking) {
      asking = true;
      const tool = s.items.find((it): it is Extract<AgentItem, { kind: "tool" }> => it.kind === "tool" && it.id === pending.toolId);
      void answer(tool).then((approval) => {
        asking = false;
        return host.handle({ type: "session.answer", id: session.id, approval });
      });
    }
  });

  // After subscribing, so the view gets the new session's event.
  if (!last) await host.handle({ type: "session.create", session });
  else if (last.mode !== o.mode) await host.handle({ type: "session.set", id: last.id, set: { mode: o.mode } });

  async function answer(tool: Extract<AgentItem, { kind: "tool" }> | undefined): Promise<Approval> {
    const what = tool ? `${tool.name} ${summary(tool.args)}` : "a tool call";
    if (!rl) {
      process.stderr.write(`\n  denied (no one to ask): ${what}\n`);
      return "deny";
    }
    const a = (await rl.question(`\n  Allow ${what}? [y]es, [a]lways, [n]o: `)).trim().toLowerCase();
    return a === "y" || a === "yes" ? "once" : a === "a" || a === "always" ? "always" : "deny";
  }

  const turn = async (text: string) => {
    try {
      await host.handle({ type: "session.send", id: session.id, text, ctx });
      const s = view.sessions[session.id];
      if (s?.items.at(-1)?.kind === "plan" && o.mode === "plan") out.write("\n(The plan is ready: run ngtr -c --mode auto-edit to carry it out.)\n");
      out.write("\n");
      return true;
    } catch (e) {
      process.stderr.write(`\nngtr: ${e instanceof Error ? e.message : String(e)}\n`);
      return false;
    }
  };

  // Ctrl-C stops the running turn; a second one quits.
  let stopping = false;
  process.on("SIGINT", () => {
    if (stopping || !view.running[session.id]) process.exit(130);
    stopping = true;
    void host.handle({ type: "session.stop", id: session.id }).finally(() => (stopping = false));
  });

  if (o.command === "print") {
    if (!o.task.trim()) fail("-p needs a task.");
    // Not process.exit: that drops stdout still on its way to a pipe and the session's last save (host.ts waits 600 ms).
    process.exitCode = (await turn(o.task)) ? 0 : 1;
    return;
  }

  process.stderr.write(`ngtr · ${project.name} · ${model} · ${o.mode}${ctx.sandbox ? " · sandbox" : " · no sandbox"}\n`);
  if (o.task.trim()) await turn(o.task);
  const prompt = rl ?? readline.createInterface({ input: process.stdin, output: process.stderr });
  for (;;) {
    const text = await prompt.question("› ").catch(() => null);
    if (text === null || text.trim() === "/exit") break;
    if (text.trim()) await turn(text);
  }
  prompt.close();
}

const summary = (args: Record<string, unknown>) => {
  const v = args.command ?? args.path ?? args.pattern ?? args.from ?? "";
  return String(v).replace(/\s+/g, " ").slice(0, 120);
};

/**
 * Prints a session's items as they change: the reply's text as it streams (on stdout with -p), and one line per tool
 * call when it ends (on stderr, so `-p`'s stdout is the reply alone). Items the session had before (a resumed one) are
 * not printed again.
 */
function itemPrinter(print: boolean, before: readonly AgentItem[]) {
  const old = new Set(before.map((it) => it.id));
  const shown = new Map<string, number>();
  return (items: AgentItem[]) => {
    for (const it of items) {
      if (old.has(it.id)) continue;
      if (it.kind === "assistant" && it.text.length > (shown.get(it.id) ?? 0)) {
        (print ? process.stdout : process.stderr).write(it.text.slice(shown.get(it.id) ?? 0));
        shown.set(it.id, it.text.length);
      } else if (it.kind === "tool" && !shown.has(it.id) && it.status !== "waiting" && it.status !== "running") {
        shown.set(it.id, 1);
        const mark = it.status === "done" ? "✓" : it.status === "error" ? "✗" : "–";
        const why = it.status === "error" ? `: ${it.output.split("\n")[0].slice(0, 160)}` : it.status === "denied" ? " (denied)" : "";
        process.stderr.write(`\n  ${mark} ${it.name} ${summary(it.args)}${why}\n`);
      }
    }
  };
}

void main();
