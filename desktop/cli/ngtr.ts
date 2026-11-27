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
import { DEFAULT_ATTENTION, type AttentionSettings } from "@/lib/agent/attention";
import { mediaKinds } from "@/lib/media/media";
import type { UsageLimits } from "@/lib/agent/limits";
import { cleanTarget } from "@/lib/agent/policy";
import { createHost } from "@/lib/agent/host";
import { browserLink } from "@/lib/agent/node/browser-link";
import { LINK_PORTS } from "@/lib/browser/link";
import { newId, type AgentItem } from "@/lib/agent/loop";
import { fileStore } from "@/lib/agent/node/file-store";
import { quickjs } from "@/lib/agent/node/script-engine";
import { applyEvent, type Approval, type CodeSession, type RunContext } from "@/lib/agent/protocol";
import type { Mode } from "@/lib/agent/tools";
import { sessionStats } from "@/lib/agent/stats";
import { serveHost } from "@/lib/agent/wire";
import { runWebTool } from "@/lib/tools/web-tools";

import { localCalls, localProject, pluginApprovals, type AskPlugin } from "../src/code/local-calls.js";
import { sandboxAvailable, useSandboxHelper } from "../src/code/tools.js";

import { followSession } from "./log.js";
import { statsText } from "./stats.js";
import { runTui } from "./tui-app.js";

const HELP = `ngtr: NeuralGTR Code in your terminal

Usage:
  ngtr [options] [task]        talk to the agent in this folder (task: the first message)
  ngtr -p <task> [options]     do one task, print the reply, exit (1 if it failed)
  ngtr host [options]          serve agent-protocol/v1 over stdio, one JSON message per line
  ngtr plugins                 list the plugins for this folder and whether each is on
  ngtr plugins off <name>      turn a plugin off again (it is asked about the next time)
  ngtr stats [--all]           sessions, tool calls, tokens and cost in this folder (--all: every folder)
  ngtr log [session] [options] replay a session (default: the last in this folder) from --from <n>;
                               --follow keeps printing what it does (also stream-json)

Options:
  --server <url>   NeuralGTR server for model requests (NGTR_SERVER, default http://127.0.0.1:3000)
  --model <id>     model to use (NGTR_MODEL, default the server's first)
  --mode <mode>    ask | auto-edit | full-auto | plan (default ask)
  --no-input       never ask: a call that needs approval is denied
  --sandbox        run commands in the sandbox (macOS; default: as you)
  -c, --continue   go on with the last session in this folder
  --dir <path>     the project folder (default: the current folder)
  --plain          line by line instead of the full-screen interface
  --no-plugins     don't load plugins (docs/product/desktop.md#plugins)
  --no-bell, --no-notify  no bell / no terminal notification when a session needs you or finishes
                   (docs/product/desktop.md#attention)
  --output-format <f>  with -p: text (the reply), json (one result object at the end) or
                   stream-json (one JSON event per line as it works); with log: text or stream-json
  --from <n>       with log: start at message n (0 is the first, -3 the third from the end)
  -f, --follow     with log: keep printing until Ctrl+C
  --max-turn-tokens <n>     stop a turn once it used n tokens (docs/product/desktop.md#usage-limits)
  --max-session-tokens <n>  stop once the session used n tokens
  --max-cost <usd>          stop once the session cost this much at list prices
  --allow <rule>, --deny <rule>  a permission rule for this run, after the project's (repeatable; a command like
                   "npm test", a tool like mcp__github__*; docs/product/desktop.md#permission-rules)
  -h, --help       this text`;

const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];

interface Options {
  command: "chat" | "print" | "host" | "plugins" | "stats" | "log";
  task: string;
  server: string;
  model: string | null;
  mode: Mode;
  input: boolean;
  sandbox: boolean;
  resume: boolean;
  dir: string;
  plain: boolean;
  plugins: boolean;
  format: OutputFormat;
  all: boolean;
  /** `ngtr log`: the first message shown, and whether to keep following. */
  from: number;
  follow: boolean;
  /** Usage caps (docs/product/desktop.md#usage-limits); 0 is no cap. */
  limits: UsageLimits;
  /** Permission rules from --allow / --deny, as the user layer (docs/product/desktop.md#permission-rules). */
  rules: string[];
  attention: AttentionSettings;
}

type OutputFormat = "text" | "json" | "stream-json";
const FORMATS: OutputFormat[] = ["text", "json", "stream-json"];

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
    plugins: true,
    format: "text",
    all: false,
    from: 0,
    follow: false,
    limits: { turnTokens: 0, sessionTokens: 0, sessionCost: 0 },
    rules: [],
    attention: { ...DEFAULT_ATTENTION },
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
    else if (a === "--max-turn-tokens" || a === "--max-session-tokens" || a === "--max-cost") {
      const n = Number(value(i++, a));
      if (!Number.isFinite(n) || n < 0) fail(`${a} needs a number (0 is no cap).`);
      o.limits = { ...o.limits, [a === "--max-turn-tokens" ? "turnTokens" : a === "--max-session-tokens" ? "sessionTokens" : "sessionCost"]: n };
    }
    else if (a === "--allow" || a === "--deny") {
      const text = value(i++, a);
      const target = cleanTarget(text);
      if (!target) fail(`${a} "${text}" isn't a rule: a command (optionally with *, no ; & | $ or redirects) or a tool name.`);
      o.rules.push(`${a.slice(2)} ${target}`);
    }
    else if (a === "--plain") o.plain = true;
    else if (a === "--no-plugins") o.plugins = false;
    else if (a === "--no-bell") o.attention.sound = false;
    else if (a === "--no-notify") o.attention.notify = false;
    else if (a === "--output-format") {
      const f = value(i++, a) as OutputFormat;
      if (!FORMATS.includes(f)) fail(`--output-format is one of ${FORMATS.join(", ")}.`);
      o.format = f;
    } else if (a === "--all") o.all = true;
    else if (a === "--from") {
      const v = value(i++, a);
      if (!/^-?\d+$/.test(v)) fail("--from takes a message number, like 0 or -3.");
      o.from = Number(v);
    } else if (a === "-f" || a === "--follow") o.follow = true;
    else if (a.startsWith("-")) fail(`Unknown option ${a}. See ngtr --help.`);
    else rest.push(a);
  }
  if ((rest[0] === "host" || rest[0] === "plugins" || rest[0] === "stats" || rest[0] === "log") && o.command === "chat") {
    o.command = rest[0];
    rest.shift();
  }
  if (o.command === "chat" || o.command === "plugins") o.task = rest.join(" ");
  else if (o.command === "stats" && rest.length) fail(`Unknown: ngtr stats ${rest.join(" ")}. Use ngtr stats, or ngtr stats --all.`);
  else if (o.command === "log") {
    if (rest.length > 1) fail("ngtr log takes one session id.");
    o.task = rest[0] ?? "";
    if (o.format === "json") fail("ngtr log prints text or stream-json.");
  }
  if (o.format !== "text" && o.command !== "print" && o.command !== "log") fail("--output-format goes with -p or log.");
  if ((o.from || o.follow) && o.command !== "log") fail("--from and --follow go with ngtr log.");
  if (o.all && o.command !== "stats") fail("--all goes with ngtr stats.");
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
  const started = Date.now();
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

  if (o.command === "plugins") return pluginsCommand(dir, project.root, o.task);

  // The host's request code uses the app's own paths ("/api/chat"): they go to the server. Other URLs go as they are.
  const origin = new URL(o.server).origin;
  const send = globalThis.fetch.bind(globalThis);
  // It names itself to the server (`NeuralGTR-ngtr/<version>`), so a server that no longer answers this version says
  // so (NEURALGTR_MIN_CLIENT, web/src/lib/server/accounts/client-version.ts).
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (!(typeof input === "string" && input.startsWith("/"))) return send(input, init);
    const headers = new Headers(init?.headers);
    if (!headers.has("user-agent")) headers.set("user-agent", `NeuralGTR-ngtr/${VERSION.replace(/^v/, "")}`);
    return send(`${origin}${input}`, { ...init, headers });
  };

  const rules: Record<string, string[]> = {};
  // Who is asked about a plugin that isn't on yet: the full-screen interface's card, a line on stderr in the plain
  // one, nobody with -p, --no-input or host (only plugins turned on before run there).
  let askPlugin: AskPlugin | null = null;
  const call = localCalls(project, dir, { askPlugin: () => askPlugin, plugins: o.plugins }) as <T>(channel: string, arg?: unknown) => Promise<T>;
  const host = createHost({
    call,
    pluginEngine: o.plugins ? quickjs : undefined,
    complete: streamCompletion,
    webTool: runWebTool,
    describe: describeAttachments,
    // One session in one folder, with no app to make worktrees: no helper sessions or project board.
    settings: () => ({ ...DEFAULT_CODE_SETTINGS, team: false, limits: o.limits, rules: o.rules }),
    skillsOff: () => new Set(),
    // "Always" lasts for this run only: ngtr doesn't write the app's saved approvals.
    rules: { read: (id) => rules[id] ?? [], write: (id, list) => void (rules[id] = [...list]) },
    store: fileStore(path.join(dir, "sessions"), { log: process.env.NEURALGTR_SESSION_LOG === "1" }),
    // The user's own browser, through the extension: ngtr takes the first free port after the desktop app's.
    userBrowser: browserLink({ dir, ports: LINK_PORTS.slice(1), name: "ngtr", client: "ngtr" }),
  });

  if (o.command === "log") {
    await host.load();
    const mine = Object.values(host.snapshot().sessions);
    const target = o.task ? mine.find((s) => s.id === o.task || s.id.startsWith(o.task)) : mine.filter((s) => s.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!target) return fail(o.task ? `No session ${o.task}. ngtr stats --all lists where sessions are.` : `No sessions in ${project.name} yet.`);
    if (o.format === "text") process.stderr.write(`${target.title} · ${target.id}${o.follow ? " · following (Ctrl+C to stop)" : ""}\n`);
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    await followSession(path.join(dir, "sessions"), target.id, { format: o.format === "stream-json" ? "stream-json" : "text", from: o.from, follow: o.follow, write: (t) => t && process.stdout.write(t), signal: stop.signal });
    if (o.format === "text") process.stdout.write("\n");
    return;
  }

  if (o.command === "stats") {
    await host.load();
    // Prices come with the server's model list; offline, the table just has no costs.
    const prices = await Promise.race([fetchModels(), new Promise<ModelInfo[]>((r) => setTimeout(() => r([]), 3000).unref())])
      .then((list) => Object.fromEntries(list.flatMap((m) => (m.pricing ? [[m.id, m.pricing]] : []))))
      .catch(() => ({}));
    process.stdout.write(statsText(Object.values(host.snapshot().sessions).filter((s) => o.all || s.projectId === project.id), o.all ? "every folder" : project.name, prices));
    return;
  }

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
    media: mediaKinds(models),
  };

  await host.load();
  let view = host.snapshot();
  const last = o.resume ? Object.values(view.sessions).filter((s) => s.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt)[0] : undefined;
  const session: CodeSession = last ?? { id: newId(), projectId: project.id, title: "New session", createdAt: Date.now(), updatedAt: Date.now(), items: [], todos: [], mode: o.mode, model };

  // The full-screen interface, in a terminal that can show it (a pipe or a dumb terminal gets the plain one).
  if (o.command === "chat" && !o.plain && o.input && process.stdout.isTTY && process.env.TERM !== "dumb") {
    if (!last) await host.handle({ type: "session.create", session });
    else if (last.mode !== o.mode) await host.handle({ type: "session.set", id: last.id, set: { mode: o.mode } });
    await runTui({
      host,
      view: host.snapshot(),
      session,
      ctx,
      project: project.name,
      mode: o.mode,
      task: o.task,
      models,
      version: VERSION,
      call,
      setPluginAsker: (a) => (askPlugin = a),
      attention: o.attention,
    });
    // The last save is 600 ms behind (host.ts); then nothing keeps the process alive.
    setTimeout(() => process.exit(0), 800);
    return;
  }

  // With --output-format json or stream-json, stdout carries JSON only; what people read goes to stderr.
  const json = o.command === "print" && o.format !== "text";
  const out = o.command === "print" && !json ? process.stdout : process.stderr;
  const emit = (event: Record<string, unknown>) => o.format === "stream-json" && process.stdout.write(`${JSON.stringify(event)}\n`);
  const rl = o.input ? readline.createInterface({ input: process.stdin, output: process.stderr }) : null;
  if (rl && o.command === "chat")
    askPlugin = async (q) => {
      process.stderr.write(`\n  Plugin ${q.name}${q.scope === "project" ? " (from this project)" : ""}: ${q.summary.replace(/\n/g, "\n  ")}\n  From ${q.dir}\n`);
      const a = (await rl.question("  Turn it on? [y]es, [n]o: ")).trim().toLowerCase();
      return a === "y" || a === "yes";
    };
  const before = new Set((last?.items ?? []).map((it) => it.id));
  const printer = json ? jsonPrinter(before, emit) : itemPrinter(o.command === "print", before);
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
    emit({ type: "start", session: session.id, model, project: project.name, mode: o.mode, sandbox: ctx.sandbox });
    const sent = await turn(o.task);
    const items = (view.sessions[session.id]?.items ?? []).filter((it) => !before.has(it.id));
    const error = items.findLast((it) => it.kind === "error");
    const ok = sent && !error;
    if (json) {
      const reply = items.findLast((it) => it.kind === "assistant" && !!it.text.trim());
      const stats = sessionStats(items);
      const result = {
        type: "result",
        ok,
        session: session.id,
        model,
        text: reply?.kind === "assistant" ? reply.text.trim() : "",
        ...(error?.kind === "error" ? { error: error.text } : !sent ? { error: "The turn failed (see stderr)." } : {}),
        tool_calls: stats.toolCalls,
        files_changed: stats.filesChanged,
        usage: { input_tokens: stats.usage.input, output_tokens: stats.usage.output, cached_tokens: stats.usage.cached },
        duration_ms: Date.now() - started,
      };
      process.stdout.write(`${JSON.stringify(result)}\n`);
    }
    // Not process.exit: that drops stdout still on its way to a pipe and the session's last save (host.ts waits 600 ms).
    process.exitCode = ok ? 0 : 1;
    return;
  }

  process.stderr.write(`ngtr · ${project.name} · ${model} · ${o.mode}${ctx.sandbox ? " · sandbox" : " · no sandbox"}\n`);
  if (o.task.trim()) await turn(o.task);
  const prompt = rl ?? readline.createInterface({ input: process.stdin, output: process.stderr });
  for (;;) {
    const text = await prompt.question("› ").catch(() => null);
    if (text === null || text.trim() === "/exit") break;
    // Connecting the browser extension: a code to type into it (the full-screen interface shows a panel instead).
    if (/^\/browser(\s+pair)?\s*$/.test(text.trim())) {
      const s = await host.handle({ type: "browser.pair" });
      process.stderr.write(s.error ? `${s.error}\n` : `Enter this code in the NeuralGTR extension (toolbar button → More → Settings): ${s.pairing?.code} (works once, for 5 minutes)\n`);
      continue;
    }
    if (text.trim()) await turn(text);
  }
  prompt.close();
}

declare const __NGTR_VERSION__: string | undefined;
const VERSION = typeof __NGTR_VERSION__ === "string" ? __NGTR_VERSION__ : "dev";

/** `ngtr plugins` and `ngtr plugins off <name>`: what is found for this folder, and turning one off again. */
async function pluginsCommand(stateDir: string, root: string, args: string): Promise<void> {
  const approvals = pluginApprovals(stateDir, root);
  const [sub, ...rest] = args.split(/\s+/).filter(Boolean);
  if (sub === "off") {
    const name = rest.join(" ");
    if (!name) fail("ngtr plugins off needs a plugin's name.");
    if (!(await approvals.forget(name))) fail(`No plugin ${name} is on here. See ngtr plugins.`);
    process.stdout.write(`${name} is off. ngtr asks about it again the next time it starts.\n`);
    return;
  }
  if (sub) fail(`Unknown: ngtr plugins ${sub}. Use ngtr plugins, or ngtr plugins off <name>.`);
  const list = await approvals.list(null);
  if (!list.length) {
    process.stdout.write("No plugins. Put one in ~/.neuralgtr/plugins/<name>/ or this project's .neuralgtr/plugins/ (docs/product/desktop.md#plugins).\n");
    return;
  }
  for (const p of list) {
    process.stdout.write(`${p.approved ? "on " : "off"}  ${p.name}${p.version ? ` ${p.version}` : ""}  (${p.scope === "project" ? "this project" : "yours"})\n`);
    if (p.description) process.stdout.write(`     ${p.description}\n`);
    if (p.points.length) process.stdout.write(`     hooks: ${p.points.join(", ")}\n`);
    if (p.error) process.stdout.write(`     ${p.error}\n`);
  }
  if (list.some((p) => !p.approved)) process.stdout.write("\nA plugin that is off is asked about when ngtr starts a turn.\n");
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
function itemPrinter(print: boolean, old: ReadonlySet<string>) {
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

/**
 * `-p --output-format stream-json`: one event per line as the turn goes. `text` carries the reply as it streams (a
 * `delta` per piece, `id` per reply), `tool` one line per call when it ends; `start` and `result` frame them.
 */
function jsonPrinter(old: ReadonlySet<string>, emit: (event: Record<string, unknown>) => void) {
  const shown = new Map<string, number>();
  return (items: AgentItem[]) => {
    for (const it of items) {
      if (old.has(it.id)) continue;
      if (it.kind === "assistant" && it.text.length > (shown.get(it.id) ?? 0)) {
        emit({ type: "text", id: it.id, delta: it.text.slice(shown.get(it.id) ?? 0) });
        shown.set(it.id, it.text.length);
      } else if (it.kind === "tool" && !shown.has(it.id) && it.status !== "waiting" && it.status !== "running") {
        shown.set(it.id, 1);
        emit({ type: "tool", id: it.id, name: it.name, args: it.args, status: it.status, output: it.output, ...(it.exitCode !== undefined ? { exit_code: it.exitCode } : {}) });
      } else if (it.kind === "error" && !shown.has(it.id)) {
        shown.set(it.id, 1);
        emit({ type: "error", id: it.id, text: it.text });
      }
    }
  };
}

void main();
