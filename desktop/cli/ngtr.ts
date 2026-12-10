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

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import v8 from "node:v8";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { Readable, Writable } from "node:stream";

import { fetchModels, streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { chooseModel } from "@/lib/models/model-choice";
import { parseExternalId } from "@/lib/models/providers";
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
import { bugReport, hostState, logTo, MAX_PROFILE_MS, tailLog } from "@/lib/agent/node/diagnostics";
import { applyNetwork, describeNetwork, loadNetworkSettings } from "@/lib/network/corporate";
import { runWebTool } from "@/lib/tools/web-tools";

import { localCalls, localProject, pluginApprovals, type AskPlugin } from "../src/code/local-calls.js";
import { sandboxAvailable, useSandboxHelper } from "../src/code/tools.js";

import { fileAttachment, mentionAttachments, resolvePath, shellAttachment } from "./attach.js";
import { addProvider, login, logout, providerConnections, providersText, readAccount, readProviders, removeProvider, serviceOrigin } from "./account.js";
import { EXIT_LIMITED, lastChat, runChat } from "./chat.js";
import { envConnections, envHeaders, envKeyNames, envSearchBackend } from "./env-keys.js";
import { followSession } from "./log.js";
import { addUserServer, mcpAuth, mcpCalls, mcpListText, openInBrowser, remoteServer, removeUserServer } from "./mcp.js";
import { exportText, findSession, modelsText, pickModel, readSessionFile, sessionsText } from "./sessions.js";
import { standalone } from "./standalone.js";
import { awaitAnswer, installKind, paths, registerRunning, runningList, sendControl, uninstall, upgrade, type Paths } from "./upkeep.js";
import { statsText } from "./stats.js";
import { runTui } from "./tui-app.js";

declare const __NGTR_SERVER__: string | undefined;
/**
 * The NeuralGTR service a build talks to when nothing else is named (NEURALGTR_ACCOUNT_SERVER at build time,
 * scripts/build-cli.mjs): ngtr from npm or Homebrew works as a guest there, or signed in with ngtr login. A build
 * without it (a checkout) uses the web app running next to it.
 */
const DEFAULT_SERVER = typeof __NGTR_SERVER__ === "string" && __NGTR_SERVER__ ? __NGTR_SERVER__ : "http://127.0.0.1:3000";

const HELP = `ngtr: NeuralGTR in your terminal: Code, and chats

Usage:
  ngtr [options] [task]        talk to the agent in this folder (task: the first message)
  ngtr -p <task> [options]     do one task, print the reply, exit (1 if it failed)
  ngtr chat [message]          a plain chat with a model, no project tools (-c goes on with the last chat;
                               --search auto|on|off; @path attaches a file; /help inside)
  ngtr chat -p <message>       one question, the reply on stdout (or pipe the message in)
  ngtr login [--server <url>]  sign in to your NeuralGTR account in your browser: your models, keys and allowance
  ngtr logout                  sign out (the session ends on the service too)
  ngtr account                 which account and service ngtr uses
  ngtr host [options]          serve agent-protocol/v1 over stdio, one JSON message per line
  ngtr plugins                 list the plugins for this folder and whether each is on
  ngtr plugins off <name>      turn a plugin off again (it is asked about the next time)
  ngtr stats [--all]           sessions, tool calls, tokens and cost in this folder (--all: every folder)
  ngtr log [session] [options] replay a session (default: the last in this folder) from --from <n>;
                               --follow keeps printing what it does (also stream-json)
  ngtr session list [--all] [--archived] [--json]   the saved sessions in this folder (--all: every folder)
  ngtr session delete <id>     delete a saved session (an id or its start)
  ngtr session export <id> [--out <file>] [--strip]   a session as the app's session file (stdout without --out);
                               --strip removes secrets, file contents and paths before sharing
  ngtr session import <file>   add sessions from a file (the app's or ngtr's; - reads stdin)
  ngtr mcp list                the MCP servers ngtr uses here: yours and the project's
  ngtr mcp add <name> <command...> | <url>   add one of yours (--env K=V, --header K:V; repeatable)
  ngtr mcp remove <name>       remove one of yours
  ngtr mcp auth <name>         sign in to a remote server that asks for it (OAuth, in your browser)
  ngtr mcp logout <name>       forget that sign-in
  ngtr models [--json]         the models ngtr can use (from the server, your added models, or the environment's keys)
  ngtr models add <provider> [--key <key>]   add a provider's models with your key (anthropic, openai, openrouter,
                               gemini, ...); without --key it asks, unseen
  ngtr models add <url> [--key <key>] [--name <n>] [--models a,b]   an OpenAI-compatible server (Ollama, LM Studio, vLLM)
  ngtr models keys             the models you added (names only)
  ngtr models remove <name>    remove one
  ngtr reload                  running ngtrs re-read skills, commands, plugins, MCP servers and models
  ngtr debug config|paths      what ngtr runs with, and where it keeps things (no keys shown)
  ngtr debug logs              where ngtr's log is, and its last lines
  ngtr debug state [--pid <n>] what a running ngtr's agent host is doing (counts and states; --with-titles adds titles)
  ngtr debug cpu-profile [--pid <n>] [--seconds 10]   a CPU profile of a running ngtr
  ngtr debug heap-dump [--pid <n>]   a heap snapshot of a running ngtr (or of this one)
  ngtr debug report [--out <file>] [--with-titles]   a bug report to read and share yourself (nothing is sent)
  ngtr upgrade [--check]       install the newest ngtr from npm
  ngtr uninstall [--purge]     remove ngtr (--purge: its saved sessions too, after asking)

Options:
  --server <url>   NeuralGTR server for model requests (NGTR_SERVER; default the one ngtr login signed in to,
                   else ${DEFAULT_SERVER}, as a guest)
  --standalone     no NeuralGTR server: models straight from your providers, with keys from the environment
                   (ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY, ... or NGTR_BASE_URL +
                   NGTR_API_KEY; web search with NGTR_SEARCH=<exa|tavily|firecrawl|parallel>:<key>) (NGTR_STANDALONE=1)
  --env-keys       with a server: send those environment keys with each request, as the app sends keys kept on
                   a device (NGTR_ENV_KEYS=1)
  --model <id>     model to use, id#fast or id#deep for a variant (NGTR_MODEL, default the same as the app's Code)
  --mode <mode>    ask | auto-edit | full-auto | plan (default ask)
  --agent <name>   the agent to work as (built-in or from .neuralgtr/agents/)
  --file <path>    attach a file to the first message (repeatable; images too). @path#20-45 in a message works too
  --session <id>   go on with this saved session (an id or its start)
  --archived       keep the session out of lists (ngtr session list --archived shows it)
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
  -v, --version    the version
  -h, --help       this text`;

const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];

type Command = "chat" | "print" | "talk" | "login" | "logout" | "account" | "host" | "plugins" | "stats" | "log" | "session" | "mcp" | "models" | "reload" | "debug" | "upgrade" | "uninstall";
/** Commands named by the first word; the rest of the words are theirs (`args`). */
const SUBCOMMANDS = new Set<Command>(["login", "logout", "account", "host", "plugins", "stats", "log", "session", "mcp", "models", "reload", "debug", "upgrade", "uninstall"]);

interface Options {
  command: Command;
  task: string;
  /** The words after a subcommand (`ngtr session delete abc` → ["delete", "abc"]). */
  args: string[];
  server: string;
  /** --server or NGTR_SERVER named it; otherwise the signed-in service (ngtr login), then the built-in default. */
  serverGiven: boolean;
  /** `ngtr chat`: web search on the server (auto searches when a message needs it). */
  search: "auto" | "on" | "off";
  /** `ngtr models add --key/--name/--models`. */
  key: string | null;
  name: string | null;
  modelIds: string[];
  /** No NeuralGTR server: the environment's provider keys, in this process (cli/standalone.ts). */
  standalone: boolean;
  /** With a server: send the environment's keys along (env-keys.ts `envHeaders`). */
  envKeys: boolean;
  model: string | null;
  mode: Mode;
  agent: string | null;
  /** --file: attached to the first message. */
  files: string[];
  /** --session: go on with this one. */
  session: string | null;
  archived: boolean;
  input: boolean;
  sandbox: boolean;
  resume: boolean;
  dir: string;
  plain: boolean;
  plugins: boolean;
  format: OutputFormat;
  all: boolean;
  json: boolean;
  /** `ngtr session export --out`, `ngtr mcp add --env/--header`, `ngtr debug heap-dump --pid`, `uninstall --purge --yes`, `upgrade --check`. */
  out: string | null;
  env: string[];
  headers: string[];
  pid: number | null;
  /** `ngtr debug cpu-profile --seconds`, `ngtr debug state|report --with-titles`. */
  seconds: number;
  withTitles: boolean;
  /** `ngtr session export --strip`: fit to share (lib/agent/session-export.ts). */
  strip: boolean;
  purge: boolean;
  yes: boolean;
  check: boolean;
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

const truthy = (v: string | undefined) => !!v && v !== "0" && v.toLowerCase() !== "false";

function parseArgs(argv: string[]): Options {
  const o: Options = {
    command: "chat",
    task: "",
    args: [],
    server: process.env.NGTR_SERVER || DEFAULT_SERVER,
    serverGiven: !!process.env.NGTR_SERVER,
    search: "auto",
    key: null,
    name: null,
    modelIds: [],
    standalone: truthy(process.env.NGTR_STANDALONE),
    envKeys: truthy(process.env.NGTR_ENV_KEYS),
    model: process.env.NGTR_MODEL || null,
    mode: "ask",
    agent: null,
    files: [],
    session: null,
    archived: false,
    input: true,
    sandbox: false,
    resume: false,
    dir: process.cwd(),
    plain: false,
    plugins: true,
    format: "text",
    all: false,
    json: false,
    out: null,
    env: [],
    headers: [],
    pid: null,
    seconds: 10,
    withTitles: false,
    strip: false,
    purge: false,
    yes: false,
    check: false,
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
    // After a subcommand's command words (`ngtr mcp add x npx -y server`), everything is theirs.
    if (rest[0] === "mcp" && rest[1] === "add" && rest.length >= 3 && a !== "--env" && a !== "--header") {
      rest.push(a);
      continue;
    }
    if (a === "-h" || a === "--help") {
      process.stdout.write(`${HELP}\n`);
      process.exit(0);
    } else if (a === "-v" || a === "--version") {
      process.stdout.write(`ngtr ${VERSION}\n`);
      process.exit(0);
    } else if (a === "-p" || a === "--print") {
      o.command = "print";
      o.task = value(i++, a);
    } else if (a === "--server") {
      o.server = value(i++, a);
      o.serverGiven = true;
    } else if (a === "--search") {
      const v = value(i++, a);
      if (v !== "auto" && v !== "on" && v !== "off") fail("--search is auto, on or off.");
      o.search = v;
    } else if (a === "--key") o.key = value(i++, a);
    else if (a === "--name") o.name = value(i++, a);
    else if (a === "--models") o.modelIds = value(i++, a).split(",").map((m) => m.trim()).filter(Boolean);
    else if (a === "--standalone") o.standalone = true;
    else if (a === "--env-keys") o.envKeys = true;
    else if (a === "--model") o.model = value(i++, a);
    else if (a === "--agent") o.agent = value(i++, a);
    else if (a === "--file") o.files.push(value(i++, a));
    else if (a === "--session") o.session = value(i++, a);
    else if (a === "--archived") o.archived = true;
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
    else if (a === "--json") o.json = true;
    else if (a === "--out") o.out = value(i++, a);
    else if (a === "--strip") o.strip = true;
    else if (a === "--env") o.env.push(value(i++, a));
    else if (a === "--header") o.headers.push(value(i++, a));
    else if (a === "--pid") {
      const v = value(i++, a);
      if (!/^\d+$/.test(v)) fail("--pid takes a process id.");
      o.pid = Number(v);
    } else if (a === "--seconds") {
      const v = Number(value(i++, a));
      if (!Number.isInteger(v) || v < 1 || v * 1000 > MAX_PROFILE_MS) fail(`--seconds takes a whole number from 1 to ${MAX_PROFILE_MS / 1000}.`);
      o.seconds = v;
    } else if (a === "--with-titles") o.withTitles = true;
    else if (a === "--purge") o.purge = true;
    else if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--check") o.check = true;
    else if (a === "--from") {
      const v = value(i++, a);
      if (!/^-?\d+$/.test(v)) fail("--from takes a message number, like 0 or -3.");
      o.from = Number(v);
    } else if (a === "-f" || a === "--follow") o.follow = true;
    else if (a === "-" && rest[0] === "session") rest.push(a);
    else if (a.startsWith("-")) fail(`Unknown option ${a}. See ngtr --help.`);
    else rest.push(a);
  }
  // `ngtr chat [message]` (and `ngtr chat -p <message>`): a plain chat, not the coding agent (cli/chat.ts).
  if (rest[0] === "chat" && (o.command === "chat" || o.command === "print")) {
    rest.shift();
    o.args = [o.command === "print" ? "once" : ""];
    o.task = o.command === "print" ? [o.task, ...rest].join(" ") : rest.join(" ");
    o.command = "talk";
    rest.splice(0);
  }
  if (SUBCOMMANDS.has(rest[0] as Command) && o.command === "chat") {
    o.command = rest[0] as Command;
    rest.shift();
    o.args = rest.splice(0);
  }
  if (o.command === "chat" || o.command === "plugins") o.task = (o.command === "plugins" ? o.args : rest).join(" ");
  else if (o.command === "stats" && o.args.length) fail(`Unknown: ngtr stats ${o.args.join(" ")}. Use ngtr stats, or ngtr stats --all.`);
  else if (o.command === "log") {
    if (o.args.length > 1) fail("ngtr log takes one session id.");
    o.task = o.args[0] ?? "";
    if (o.format === "json") fail("ngtr log prints text or stream-json.");
  }
  if (o.format !== "text" && o.command !== "print" && o.command !== "log") fail("--output-format goes with -p or log.");
  if (o.search !== "auto" && o.command !== "talk") fail("--search goes with ngtr chat.");
  if ((o.key || o.name || o.modelIds.length) && !(o.command === "models" && o.args[0] === "add")) fail("--key, --name and --models go with ngtr models add.");
  if ((o.from || o.follow) && o.command !== "log") fail("--from and --follow go with ngtr log.");
  if (o.all && o.command !== "stats" && o.command !== "session") fail("--all goes with ngtr stats or ngtr session list.");
  if (o.json && o.command !== "session" && o.command !== "models" && o.command !== "mcp") fail("--json goes with ngtr session list, ngtr models or ngtr mcp list.");
  if ((o.files.length || (o.archived && o.command !== "session") || o.session || o.agent) && o.command !== "print" && o.command !== "chat") fail("--file, --session, --archived and --agent go with -p or the interface.");
  if (o.strip && !(o.command === "session" && o.args[0] === "export")) fail("--strip goes with ngtr session export.");
  if (o.session && o.resume) fail("--session and --continue both pick a session; use one.");
  if (o.standalone && o.envKeys) fail("--env-keys goes with a server; --standalone uses the keys itself.");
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
  // Corporate networks: ~/.neuralgtr/network.json and NEURALGTR_* variables (docs/operations/corporate-networks.md).
  try {
    applyNetwork(loadNetworkSettings());
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  // Commands that never touch the folder's files (chats, the account, saved models) run anywhere, the home folder too;
  // the rest are the agent's and keep to a project folder.
  const anywhere = ["talk", "login", "logout", "account", "models"].includes(o.command);
  const project = (() => {
    try {
      return { ...localProject(o.dir), ...(o.sandbox ? { sandbox: true } : {}) };
    } catch (e) {
      if (anywhere) return { id: "local:chat", name: "ngtr", root: path.resolve(o.dir), network: true };
      return fail(e instanceof Error ? e.message : String(e));
    }
  })();
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  // Signed in (ngtr login): that service, unless --server or NGTR_SERVER names another.
  const account = readAccount(dir);
  if (account && !o.serverGiven) o.server = account.server;
  if (o.command === "login") {
    if (o.args.length) fail("ngtr login takes no arguments; --server names the service.");
    const server = serviceOrigin(o.server) ?? fail(`${o.server} isn't a NeuralGTR service's address (https, or http on this computer).`);
    try {
      const a = await login(dir, server, openInBrowser);
      process.stdout.write(`Signed in to ${a.server} as ${a.email}. ngtr now uses your account's models, keys and allowance there.\n`);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
    return;
  }
  if (o.command === "logout") {
    const a = await logout(dir);
    process.stdout.write(a ? `Signed out of ${a.server}.\n` : "ngtr isn't signed in.\n");
    return;
  }
  if (o.command === "account") {
    process.stdout.write(account ? `Signed in to ${account.server} as ${account.email}.\n` : `Not signed in: ngtr uses ${o.server} as a guest. ngtr login signs in.\n`);
    return;
  }

  if (o.command === "plugins") return pluginsCommand(dir, project.root, o.task);
  // The file itself, not the `bin/ngtr` link npm and Homebrew put on PATH: where it lives says how it was installed.
  const script = (() => {
    try {
      return realpathSync(process.argv[1] ?? "ngtr");
    } catch {
      return process.argv[1] ?? "ngtr";
    }
  })();
  const where = paths(dir, project.root, script);
  if (o.command === "upgrade") {
    process.exitCode = await upgrade(VERSION, script, o.check);
    return;
  }
  if (o.command === "uninstall") {
    process.exitCode = await uninstall(script, dir, { purge: o.purge, yes: o.yes, confirm: confirmLine });
    return;
  }
  if (o.command === "reload") {
    if (o.args.length) fail("ngtr reload takes no arguments.");
    const asked = sendControl(where.run, "reload");
    process.stdout.write(asked.length ? `Asked ${asked.length} running ngtr to reload: ${asked.map((r) => `${r.project} (${r.pid})`).join(", ")}.\n` : "No ngtr is running.\n");
    return;
  }
  if (o.command === "debug") return debugCommand(o, where, project.root);
  if (o.command === "mcp") return mcpCommand(o, dir, project.root);

  // Models added with `ngtr models add` (account.ts): kept in ngtr's folder, sent with every request.
  if (o.command === "models" && o.args.length) return modelsCommand(o, dir);
  const saved = providerConnections(readProviders(dir));
  // The keys in the environment (env-keys.ts): what --standalone runs on, or what --env-keys sends to the server.
  const envConns = o.standalone || o.envKeys ? envConnections(process.env) : [];
  const envSearch = o.standalone || o.envKeys ? envSearchBackend(process.env) : null;
  const local = o.standalone ? standalone([...saved, ...envConns], envSearch) : null;
  if (local && !envConns.length && !saved.length) fail("--standalone needs a provider key in the environment: ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY, DEEPSEEK_API_KEY, XAI_API_KEY, MISTRAL_API_KEY, GROQ_API_KEY, CEREBRAS_API_KEY, TOGETHER_API_KEY, FIREWORKS_API_KEY, or NGTR_BASE_URL (+ NGTR_API_KEY) for an OpenAI-compatible server.");
  const extra = o.envKeys ? envHeaders(envConns, envSearch) : {};
  // Models added with ngtr models add are called from this computer, never through the server: their keys stay here,
  // and a server on this computer or your network (Ollama, LM Studio) is reachable while the service isn't.
  const mine = !local && saved.length ? standalone(saved, null) : null;
  // The account's session goes only to the service it came from.
  const bearer = account && new URL(o.server).origin === account.server ? account.token : null;

  // The host's request code uses the app's own paths ("/api/chat"): they go to the server (or, with --standalone, to
  // cli/standalone.ts in this process). Other URLs go as they are.
  const origin = new URL(o.server).origin;
  const send = globalThis.fetch.bind(globalThis);
  // It names itself to the server (`NeuralGTR-ngtr/<version>`), so a server that no longer answers this version says
  // so (NEURALGTR_MIN_CLIENT, web/src/lib/server/accounts/client-version.ts).
  const toServer = (input: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (!headers.has("user-agent")) headers.set("user-agent", `NeuralGTR-ngtr/${VERSION.replace(/^v/, "")}`);
    for (const [k, v] of Object.entries(extra)) if (!headers.has(k)) headers.set(k, v);
    if (bearer) headers.set("authorization", `Bearer ${bearer}`);
    return send(`${origin}${input}`, { ...init, headers });
  };
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!(typeof input === "string" && input.startsWith("/"))) return send(input, init);
    if (local) return local.fetch(input, init);
    if (!mine) return toServer(input, init);
    const route = input.split("?")[0];
    if (route === "/api/chat" && typeof init?.body === "string") {
      const id = parseExternalId((JSON.parse(init.body) as { model?: string }).model)?.connectionId;
      if (id && mine.connections.some((c) => c.id === id)) return mine.fetch(input, init);
    }
    if (route !== "/api/models") return toServer(input, init);
    // The server's models and your own, in one list; your own alone when the server can't be reached.
    const [server, own] = await Promise.all([toServer(input, init).catch(() => null), mine.fetch(input, init)]);
    const ownList = ((await own.json()) as { data: unknown[] }).data;
    if (!server?.ok) return ownList.length ? Response.json({ data: ownList }) : (server ?? Response.json({ error: `Couldn't reach ${origin}.` }, { status: 502 }));
    const list = (await server.json()) as { data?: unknown[] };
    return Response.json({ ...list, data: [...(list.data ?? []), ...ownList] });
  };
  const serverName = local ? "your providers (--standalone)" : origin;

  if (o.command === "talk") {
    const models = await fetchModels().catch((e: unknown) => fail(local ? `Couldn't list your providers' models (${e instanceof Error ? e.message : String(e)}).` : `Couldn't reach ${origin} (${e instanceof Error ? e.message : String(e)}). Pass --server, sign in with ngtr login, or run --standalone with a provider key.`));
    const picked = o.model ? pickModel(models, o.model) : null;
    if (picked && "error" in picked) return fail(picked.error);
    const model = picked ? picked.model : local ? models[0]?.id : chooseModel(models, "", true);
    if (!model) return fail(models.length ? `${serverName} only offers models from your own providers; pick one with --model (ngtr models lists them).` : `${serverName} offers no models.`);
    const resume = o.resume ? lastChat(dir) : null;
    if (o.resume && !resume) return fail("There's no chat to go on with yet.");
    // Piped input is one question, after the message if there is one (`git diff | ngtr chat "review this"`): the reply,
    // then exit.
    const piped = !process.stdin.isTTY ? (await new Response(Readable.toWeb(process.stdin) as ReadableStream).text()).trim() : "";
    const first = [o.task, piped].filter(Boolean).join("\n\n");
    const once = o.args[0] === "once" || !process.stdin.isTTY;
    if (once && !first) return fail("ngtr chat -p needs a message.");
    process.exitCode = await runChat({ dir, root: process.cwd(), models, model, search: o.search, first, once, resume, out: process.stdout, err: process.stderr });
    return;
  }

  const rules: Record<string, string[]> = {};
  // Who is asked about a plugin that isn't on yet: the full-screen interface's card, a line on stderr in the plain
  // one, nobody with -p, --no-input or host (only plugins turned on before run there).
  let askPlugin: AskPlugin | null = null;
  // Other yes/no questions (a project's MCP servers): the interface's card, a line on stderr, or nobody.
  let askConfirm: ((title: string, text: string) => Promise<boolean>) | null = null;
  const localCall = localCalls(project, dir, { askPlugin: () => askPlugin, plugins: o.plugins }) as <T>(channel: string, arg?: unknown) => Promise<T>;
  // MCP servers are ngtr's own (cli/mcp.ts); every other desktop call is answered by local-calls.ts.
  const mcp = mcpCalls({ state: dir, root: project.root, sandbox: o.sandbox, ask: () => (askConfirm ? (q) => askConfirm!("MCP servers", q) : null) });
  process.once("exit", () => mcp.close());
  const mcpRunning = new Map<string, AbortController>();
  const call = (async (channel: string, arg?: unknown) => {
    const a = (arg ?? {}) as Record<string, unknown>;
    if (channel === "code:mcp-tools") return mcp.tools();
    if (channel === "code:mcp-call") {
      const id = typeof a.callId === "string" ? a.callId : String(Math.random());
      const ctl = new AbortController();
      mcpRunning.set(id, ctl);
      try {
        const session = typeof a.session === "string" && /^[\w-]{1,100}$/.test(a.session) ? a.session : undefined;
        return await mcp.call(String(a.name), (a.args && typeof a.args === "object" ? a.args : {}) as Record<string, unknown>, ctl.signal, session);
      } finally {
        mcpRunning.delete(id);
      }
    }
    if (channel === "code:abort") mcpRunning.get(String(a.callId))?.abort();
    return localCall(channel, arg);
  }) as <T>(channel: string, arg?: unknown) => Promise<T>;
  const host = createHost({
    app: "ngtr",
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

  if (o.command === "session") return sessionCommand(o, host, project);

  if (o.command === "models") {
    const list = await fetchModels().catch((e: unknown) => fail(`Couldn't list models from ${serverName} (${e instanceof Error ? e.message : String(e)}).`));
    if (o.json) process.stdout.write(`${JSON.stringify(list.map((m) => ({ id: m.id, provider: m.provider?.label ?? null, context_length: m.context_length ?? null, vision: !!m.vision, pricing: m.pricing ?? null })))}\n`);
    else process.stdout.write(modelsText(list));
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
    return fail(local ? `Couldn't list your providers' models (${e instanceof Error ? e.message : String(e)}).` : `Couldn't reach ${origin} (${e instanceof Error ? e.message : String(e)}). Start the web app (cd web && npm run dev), pass --server, or run --standalone with a provider key in the environment.`);
  }
  if (o.agent) fail(AGENT_NOT_YET);
  // --model takes the id as listed or a provider's own model name, with an optional #variant (pickModel). Without one,
  // the same default as the app's Code (lib/models/model-choice.ts), which never picks a research model or one of your
  // own providers' for you. With --standalone every model is your own, so the first is taken.
  const picked = o.model ? pickModel(models, o.model) : null;
  if (picked && "error" in picked) return fail(picked.error);
  const variant = picked?.variant;
  const model = picked ? picked.model : local ? models[0]?.id : chooseModel(models, "", true, "code");
  if (!model)
    return fail(
      local ? "Your providers list no models. With NGTR_BASE_URL, NGTR_MODELS=<id,...> names them." : models.length ? `${origin} only offers models from your own providers; pick one with --model (ngtr models lists them).` : `${origin} offers no models.`,
    );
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
  const last = o.session
    ? (findSession(Object.values(view.sessions), o.session) ?? fail(`No session ${o.session}. ngtr session list --all lists them.`))
    : o.resume
      ? Object.values(view.sessions).filter((s) => s.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt)[0]
      : undefined;
  const session: CodeSession = last ?? { id: newId(), projectId: project.id, title: "New session", createdAt: Date.now(), updatedAt: Date.now(), items: [], todos: [], mode: o.mode, model, ...(variant ? { variant } : {}), ...(o.archived ? { archived: true } : {}) };
  if (last && o.archived && !last.archived) await host.handle({ type: "session.set", id: last.id, set: { archived: true } });
  // The session keeps the plain id and the variant on its own, as the app's variant menu sets it.
  if (last && variant && last.variant !== variant) await host.handle({ type: "session.set", id: last.id, set: { variant } });
  // --file: attached to the first message, as `@path` mentions are to each one.
  const files = await Promise.all(o.files.map((f) => fileAttachment(resolvePath(process.cwd(), f), path.basename(f)))).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));

  // `ngtr reload` from another terminal: the models list again, and (full-screen) the skills, commands and plugins.
  const reloaders = new Set<() => void>([
    () =>
      void fetchModels()
        .then((list) => models.splice(0, models.length, ...list))
        .catch(() => {}),
  ]);
  if (o.command === "chat")
    registerRunning(where.run, { project: project.id, root: project.root }, { reload: () => reloaders.forEach((f) => f()), state: (titles) => hostState(host.snapshot(), titles) });
  // Errors and warnings also go to ngtr's log (`ngtr debug logs`, docs/operations/troubleshooting.md#logs).
  if (o.command === "chat" || o.command === "print") {
    const log = logTo(path.join(where.state, "ngtr.log"));
    for (const level of ["error", "warn"] as const) {
      const print = console[level].bind(console);
      console[level] = (...parts: unknown[]) => {
        print(...parts);
        log(level, ...parts);
      };
    }
  }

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
      files,
      models,
      version: VERSION,
      call,
      setPluginAsker: (a) => (askPlugin = a),
      setConfirmAsker: (a) => (askConfirm = a),
      onReload: (f) => reloaders.add(f),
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
    askConfirm = async (title, text) => {
      process.stderr.write(`\n  ${title}: ${text.replace(/\n/g, "\n  ")}\n`);
      const a = (await rl.question("  [y]es, [n]o: ")).trim().toLowerCase();
      return a === "y" || a === "yes";
    };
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

  let pending = files;
  const turn = async (text: string) => {
    try {
      const mentioned = await mentionAttachments(text, project.root);
      for (const e of mentioned.errors) process.stderr.write(`ngtr: ${e}\n`);
      const attachments = [...pending, ...mentioned.attachments];
      pending = [];
      await host.handle({ type: "session.send", id: session.id, text, ctx, ...(attachments.length ? { attachments } : {}) });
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
    // A finished turn brings an archived session back into the lists (host.ts); --archived keeps a script's run out.
    if (o.archived) await host.handle({ type: "session.set", id: session.id, set: { archived: true } });
    const items = (view.sessions[session.id]?.items ?? []).filter((it) => !before.has(it.id));
    const error = items.findLast((it) => it.kind === "error");
    const ok = sent && !error;
    // A usage limit (the allowance, a provider's quota) stopped it: the task didn't fail, it can run again later.
    const limited = error?.kind === "error" && error.limit === true;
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
        ...(limited ? { limited: true } : {}),
        tool_calls: stats.toolCalls,
        files_changed: stats.filesChanged,
        usage: { input_tokens: stats.usage.input, output_tokens: stats.usage.output, cached_tokens: stats.usage.cached },
        duration_ms: Date.now() - started,
      };
      process.stdout.write(`${JSON.stringify(result)}\n`);
    }
    // Not process.exit: that drops stdout still on its way to a pipe and the session's last save (host.ts waits 600 ms).
    // A local MCP server would keep the process alive: they stop with the task.
    mcp.close();
    process.exitCode = ok ? 0 : limited ? EXIT_LIMITED : 1;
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
    // `!command`: run in the project; its output goes with the next message (docs/product/desktop.md#ngtr).
    if (text.trim().startsWith("!")) {
      const command = text.trim().slice(1).trim();
      const r = command
        ? await call<{ output: string; exitCode?: number }>("code:tool", { project: project.id, name: "run_command", args: { command } }).catch((e: unknown) => ({ output: `Error: ${e instanceof Error ? e.message : String(e)}`, exitCode: 1 }))
        : null;
      if (r) {
        process.stderr.write(`${r.output.trimEnd()}\n${r.exitCode ? `(exit code ${r.exitCode}) ` : ""}This output goes with your next message.\n`);
        pending.push(shellAttachment(command, r.output, r.exitCode));
      } else process.stderr.write("!<command> runs it in the project; its output goes with your next message.\n");
      continue;
    }
    if (text.trim()) await turn(text);
  }
  prompt.close();
  mcp.close();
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

/** Said for --agent until custom agents reach the agent host (the agent-core work, docs/project/roadmap.md). */
const AGENT_NOT_YET = "--agent needs custom agents in the agent host, which this ngtr doesn't have yet. Use --mode, or a skill (/name) in the interface.";

/** A yes/no on the terminal, for what can't be undone; no terminal is a no. */
async function confirmLine(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const a = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return a === "y" || a === "yes";
}

/** `ngtr session list|delete|export|import`. */
async function sessionCommand(o: Options, host: ReturnType<typeof createHost>, project: { id: string; name: string }): Promise<void> {
  const [sub, ...args] = o.args;
  await host.load();
  const all = Object.values(host.snapshot().sessions);
  const here = all.filter((s) => o.all || s.projectId === project.id);
  const pick = (id: string | undefined) => {
    if (!id) fail(`ngtr session ${sub} needs a session id (ngtr session list shows them).`);
    return findSession(all, id) ?? fail(`No session ${id}, or more than one starts with it. ngtr session list --all shows them.`);
  };
  switch (sub ?? "list") {
    case "list": {
      if (args.length) fail("ngtr session list takes no more words; --all, --archived and --json are its options.");
      if (o.json) {
        process.stdout.write(`${JSON.stringify(here.filter((s) => !!s.archived === o.archived).map((s) => ({ id: s.id, title: s.title, folder: s.projectId.replace(/^local:/, ""), created_at: s.createdAt, updated_at: s.updatedAt, messages: s.items.filter((it) => it.kind === "user" && !it.auto).length, model: s.model ?? null, archived: !!s.archived })))}\n`);
        return;
      }
      const folders = o.all ? Object.fromEntries(here.map((s) => [s.projectId, path.basename(s.projectId.replace(/^local:/, ""))])) : undefined;
      process.stdout.write(sessionsText(here, { archived: o.archived, folders, now: Date.now() }));
      return;
    }
    case "delete": {
      const s = pick(args[0]);
      await host.handle({ type: "session.delete", id: s.id });
      process.stdout.write(`Deleted ${s.id.slice(0, 10)} (${s.title}).\n`);
      // The host saves a beat after a change (host.ts).
      await new Promise((r) => setTimeout(r, 800));
      return;
    }
    case "export": {
      const s = pick(args[0]);
      // The session's own folder is the one --strip replaces (it may be another folder's, with --all's ids).
      const text = exportText(s, { strip: o.strip, root: s.projectId.replace(/^local:/, ""), now: Date.now() });
      if (o.out) {
        writeFileSync(o.out, text, { mode: 0o600 });
        process.stderr.write(
          o.strip
            ? `Wrote ${s.title} to ${o.out}, with common secret shapes, file contents and paths removed. Redaction catches the usual shapes, not every secret: read it before sharing.\n`
            : `Wrote ${s.title} to ${o.out}. It holds the whole session as it is (your messages, file contents the agent read, command output): check it before sharing, or export with --strip.\n`,
        );
      } else process.stdout.write(text);
      return;
    }
    case "import": {
      const file = args[0] ?? fail("ngtr session import needs a file (or - for stdin).");
      const text = file === "-" ? readFileSync(0, "utf8") : readFileSync(file, "utf8");
      let sessions;
      try {
        sessions = readSessionFile(text, project.id, Date.now());
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
      // Each gets a new id, as in the app, so importing a file twice gives two sessions.
      await host.handle({ type: "sessions.import", sessions });
      process.stdout.write(`Added ${sessions.map((x) => `${x.id.slice(0, 10)} (${x.title})`).join(", ")} to ${project.name}. Go on with one: ngtr --session <id>\n`);
      await new Promise((r) => setTimeout(r, 800));
      return;
    }
    default:
      fail(`Unknown: ngtr session ${sub}. Use list, delete, export or import.`);
  }
}

/** `ngtr debug config|paths|logs|state|cpu-profile|heap-dump|report`: nothing secret is printed, only which keys are set. */
async function debugCommand(o: Options, where: Paths, root: string): Promise<void> {
  const [sub] = o.args;
  if (sub === "paths") {
    const rows: [string, string][] = [
      ["ngtr", where.script],
      ["state (sessions, checkpoints, approvals)", where.state],
      ["sessions", where.sessions],
      ["running ngtr's", where.run],
      ["yours (skills, commands, plugins, hooks)", where.user],
      ["this project's", where.project],
    ];
    for (const [k, v] of rows) process.stdout.write(`${k.padEnd(42)} ${v}\n`);
    return;
  }
  const config = () => ({
    version: VERSION,
    install: installKind(where.script),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    project: root,
    server: o.standalone ? null : o.server,
    standalone: o.standalone,
    env_keys: o.envKeys,
    keys_in_environment: envKeyNames(process.env),
    model: o.model,
    mode: o.mode,
    sandbox_available: sandboxAvailable(),
    // Without passwords or passphrases (docs/operations/corporate-networks.md).
    network: describeNetwork(loadNetworkSettings()),
    plugins: o.plugins,
    theme: process.env.NGTR_THEME ?? "from the terminal",
    color: process.env.NO_COLOR ? "off" : (process.env.COLORTERM ?? "256"),
    running: runningList(where.run).map((r) => ({ pid: r.pid, project: r.project })),
  });
  if (sub === "config") {
    process.stdout.write(`${JSON.stringify(config(), null, 2)}\n`);
    return;
  }
  const logFile = path.join(where.state, "ngtr.log");
  if (sub === "logs") {
    const tail = tailLog(logFile, 50);
    process.stdout.write(`${logFile}\n${tail ? `\n${tail}\n` : "Nothing logged yet.\n"}`);
    return;
  }
  // One running ngtr: the one --pid names, or the only one.
  const pick = () => {
    const running = runningList(where.run).filter((r) => o.pid === null || r.pid === o.pid);
    if (o.pid !== null && !running.length) fail(`No ngtr with process id ${o.pid} is running (ngtr debug config lists them).`);
    if (running.length > 1 && o.pid === null) fail(`${running.length} ngtr's are running; pick one with --pid (${running.map((r) => `${r.pid}: ${r.project}`).join(", ")}).`);
    return running[0] ?? null;
  };
  const stateOf = async (pid: number) => {
    sendControl(where.run, "state", pid, o.withTitles ? "titles" : "");
    const text = await awaitAnswer(where.run, pid, 10_000);
    return text ? (JSON.parse(text) as ReturnType<typeof hostState>) : null;
  };
  if (sub === "state") {
    const r = pick();
    if (!r) fail("No ngtr is running. Start one, then ask again from another terminal.");
    const state = await stateOf(r.pid);
    if (!state) fail("It didn't answer within 10 seconds.");
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    return;
  }
  if (sub === "cpu-profile") {
    const r = pick();
    if (!r) fail("No ngtr is running. Start one, then profile it from another terminal while it does the slow thing.");
    sendControl(where.run, "cpu-profile", r.pid, String(o.seconds * 1000));
    process.stdout.write(`Profiling ngtr ${r.pid} for ${o.seconds} s: do the slow thing in it now.\n`);
    const file = await awaitAnswer(where.run, r.pid, o.seconds * 1000 + 20_000);
    if (!file) fail("It didn't answer.");
    process.stdout.write(`Wrote ${file}. Open it in a browser's developer tools (Performance).\n`);
    return;
  }
  if (sub === "report") {
    const r = runningList(where.run).filter((x) => o.pid === null || x.pid === o.pid)[0];
    const report = bugReport({ app: "ngtr", facts: config(), host: r ? await stateOf(r.pid) : null, log: tailLog(logFile), withTitles: o.withTitles });
    const out = resolvePath(process.cwd(), o.out ?? `ngtr-bug-report-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`);
    writeFileSync(out, report, { mode: 0o600 });
    process.stdout.write(`Wrote ${out}. Nothing was sent: read it, then attach it where you report the problem.\n`);
    return;
  }
  if (sub === "heap-dump") {
    const running = runningList(where.run).filter((r) => o.pid === null || r.pid === o.pid);
    if (o.pid !== null && !running.length) fail(`No ngtr with process id ${o.pid} is running (ngtr debug config lists them).`);
    if (!running.length) {
      const file = v8.writeHeapSnapshot(path.join(where.state, `ngtr-${process.pid}-${Date.now()}.heapsnapshot`));
      process.stdout.write(`No other ngtr is running; wrote this one's heap to ${file}\n`);
      return;
    }
    if (running.length > 1 && o.pid === null) fail(`${running.length} ngtr's are running; pick one with --pid (${running.map((r) => `${r.pid}: ${r.project}`).join(", ")}).`);
    sendControl(where.run, "heap-dump", running[0].pid);
    const file = await awaitAnswer(where.run, running[0].pid, 60_000);
    if (!file) fail("It didn't answer within a minute.");
    process.stdout.write(`Wrote ${file}. It holds what ngtr had in memory (your session's text included): check before sharing.\n`);
    return;
  }
  fail("Use ngtr debug config, paths, logs, state, cpu-profile, heap-dump or report.");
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

/** `ngtr mcp list|add|remove|auth|logout` (docs/product/desktop.md#mcp-servers-in-ngtr). */
/** `ngtr models add|remove|keys` (account.ts): models of ngtr's own, kept in its folder. */
async function modelsCommand(o: Options, dir: string): Promise<void> {
  const [sub, what, ...more] = o.args;
  if (sub === "keys") {
    if (what) fail("ngtr models keys takes no arguments.");
    process.stdout.write(providersText(readProviders(dir)));
    return;
  }
  if (sub === "remove") {
    if (!what || more.length) fail("ngtr models remove <name> (ngtr models keys lists them).");
    process.stdout.write(removeProvider(dir, what) ? `Removed ${what}.\n` : `ngtr has no model added as ${what}.\n`);
    return;
  }
  if (sub !== "add") fail(`Unknown: ngtr models ${o.args.join(" ")}. Use ngtr models, ngtr models add, ngtr models remove or ngtr models keys.`);
  if (!what || more.length) fail("ngtr models add <provider> [--key <key>], or ngtr models add <address> [--key <key>] [--name <name>] [--models a,b] for an OpenAI-compatible server.");
  // A key on the command line stays in the shell's history: without --key it is read from stdin, unseen when typed.
  let key = o.key ?? "";
  if (!key && !/^https?:\/\//i.test(what)) key = await readSecret(`${what} API key: `);
  const r = addProvider(dir, what, { key, name: o.name ?? undefined, models: o.modelIds });
  if ("error" in r) fail(r.error);
  process.stdout.write(`Added ${r.name}. Its models are in ngtr models (--model picks one); ngtr calls it from this computer, so the key never goes to the server.\n`);
}

/** A line from stdin: typed without echo in a terminal, or read whole when piped. */
async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return (await new Response(Readable.toWeb(process.stdin) as ReadableStream).text()).trim();
  process.stderr.write(prompt);
  const rl = readline.createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  try {
    return (await rl.question("")).trim();
  } finally {
    rl.close();
    process.stderr.write("\n");
  }
}

async function mcpCommand(o: Options, state: string, root: string): Promise<void> {
  const [sub, name, ...words] = o.args;
  const need = () => name ?? fail(`ngtr mcp ${sub} needs a server name.`);
  switch (sub) {
    case undefined:
    case "list":
      process.stdout.write(await mcpListText(state, root));
      return;
    case "add": {
      try {
        const s = addUserServer(state, need(), words, o.env, o.headers);
        process.stdout.write(`Added ${name}: ${s.type === "http" ? s.url : [s.command, ...s.args].join(" ")}. Its tools come with the next message${s.type === "http" ? `; if it asks for a sign-in, run ngtr mcp auth ${name}` : ""}.\n`);
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    case "remove":
      if (words.length) fail("ngtr mcp remove takes one name.");
      process.stdout.write(removeUserServer(state, need()) ? `Removed ${name}.\n` : `You have no MCP server named ${name}.\n`);
      return;
    case "auth":
    case "logout": {
      if (words.length) fail(`ngtr mcp ${sub} takes one name.`);
      try {
        const url = await remoteServer(state, root, need());
        const auth = mcpAuth(state, openInBrowser);
        if (sub === "logout") {
          auth.signOut(url);
          process.stdout.write(`Signed out of ${name}.\n`);
        } else {
          // The server's refusal may say where its sign-in settings are (WWW-Authenticate); ask it once first.
          const probe = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}", signal: AbortSignal.timeout(15_000) }).catch(() => null);
          await probe?.body?.cancel();
          await auth.signIn(url, probe?.status === 401 ? (probe.headers.get("www-authenticate") ?? "") : "");
          process.stdout.write(`Signed in to ${name}.\n`);
        }
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    default:
      fail(`Unknown: ngtr mcp ${sub}. Use list, add, remove, auth or logout.`);
  }
}
