/**
 * `ngtr`: NeuralGTR Code in a terminal (docs/product/code.md#ngtr). It runs the same agent host as the app
 * (web/src/lib/agent/host.ts) in this process, with the same tools and sandbox (src/code/local-calls.ts), in the
 * folder it was started in. Model requests go to a NeuralGTR server (`--server`, by default the local dev server).
 *
 *   ngtr                      talk to the agent in this folder
 *   ngtr -p "fix the tests"   one task, the reply on stdout, then exit
 *   ngtr host                 agent-protocol/v1 over stdio, one JSON message per line (for the SDK)
 *   ngtr acp                  the Agent Client Protocol over stdio, for editors (cli/acp.ts)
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
import { anywhereModels } from "@/lib/models/anywhere";
import { chooseModel } from "@/lib/models/model-choice";
import { parseExternalId } from "@/lib/models/providers";
import { describeAttachments, imageDescriber } from "@/lib/chat/image-describe";
import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { DEFAULT_ATTENTION, type AttentionSettings } from "@/lib/agent/attention";
import { mediaKinds } from "@/lib/media/media";
import type { AgentFile } from "@/lib/agent/agents";
import type { UsageLimits } from "@/lib/agent/limits";
import { cleanTarget } from "@/lib/agent/policy";
import { createHost } from "@/lib/agent/host";
import { cleanHandoff, normalizeHandoffCode } from "@/lib/agent/handoff";
import { browserLink } from "@/lib/agent/node/browser-link";
import { LINK_PORTS } from "@/lib/browser/link";
import { newId, type AgentItem } from "@/lib/agent/loop";
import { fileStore, unreadLines } from "@/lib/agent/node/file-store";
import { quickjs } from "@/lib/agent/node/script-engine";
import { applyEvent, type Approval, type CodeSession, type RunContext } from "@/lib/agent/protocol";
import { questionOf, waitingCall, wouldRun, yesGuard } from "@/lib/agent/question";
import { visible } from "@/lib/agent/visible";
import { alwaysKeeps, type Mode } from "@/lib/agent/tools";
import { sessionStats } from "@/lib/agent/stats";
import { serveHost } from "@/lib/agent/wire";
import { bugReport, hostState, logTo, MAX_PROFILE_MS, tailLog } from "@/lib/agent/node/diagnostics";
import { applyNetwork, describeNetwork, loadNetworkSettings } from "@/lib/network/corporate";
import { runWebTool } from "@/lib/tools/web-tools";
import { forgetComputer, joinComputer, readLink } from "@/lib/pairing/anywhere-client";
import { keptComputers } from "@/lib/pairing/anywhere-store";

import { localProject, type AskPlugin, type LocalProject } from "../src/code/local-calls.js";
import { sandboxAvailable, useRipgrep, useSandboxHelper } from "../src/code/tools.js";

import { ndJsonStream } from "@agentclientprotocol/sdk";

import type { McpServer } from "../src/code/mcp.js";
import { serveAcp } from "./acp.js";
import { fileAttachment, mentionAttachments, resolvePath, shellAttachment } from "./attach.js";
import { accountPath, addProvider, login, logout, providerConnections, providersPath, providersText, readAccount, readProviders, removeProvider, serviceOrigin } from "./account.js";
import { EXIT_LIMITED, lastChat, runChat } from "./chat.js";
import { launchCommand, localApiConnection } from "./launch.js";
import { keepComputersIn } from "./computers.js";
import { LOCAL_SUBCOMMANDS, localModelsCommand } from "./local-models.js";
import { envConnections, envHeaders, envKeyNames, envSearchBackend } from "./env-keys.js";
import { cloudWorker } from "./cloud-worker.js";
import { elsewhereCommand } from "./elsewhere.js";
import { BACKGROUND_HOST, BRIDGE, elsewhereBridge, elsewhereHost, runDir } from "./elsewhere-host.js";
import { followSession } from "./log.js";
import { addUserServer, connectorsText, mcpAuth, mcpListText, openInBrowser, remoteServer, removeUserServer } from "./mcp.js";
import { serveMcp } from "./mcp-serve.js";
import { desktopDataDir, desktopWorkspace } from "./workspace";
import { exportText, findSession, modelsText, pickAgent, pickModel, readSessionFile, sessionsText } from "./sessions.js";
import { shareCommand, shareSession, unshareSession, type AccountService } from "./share.js";
import { standalone } from "./standalone.js";
import { awaitAnswer, installKind, paths, registerRunning, runningList, sendControl, uninstall, upgrade, type Paths } from "./upkeep.js";
import { statsText } from "./stats.js";
import { toolTarget, wholeTarget, wouldChange } from "./tui.js";
import { runTui } from "./tui-app.js";
import { languageError, loadPrefs } from "./prefs.js";
import { asCodeProject, folderCalls, openFolders } from "./projects.js";
import { runServe, serveSubcommand, type ServeAsk, type ServeFlags } from "./serve-command.js";
import { ngtrPhones, pairedText, phoneCommand } from "./phones.js";
import { pluginsCommand } from "./plugins-command.js";
import { ngtrComputer, syncSessions } from "./session-sync.js";

import { translator } from "../src/i18n.js";
import { ngtrLocale, parseLanguage, takeLanguage, useLanguage } from "./language.js";

const say = translator("ngtr.cli", ngtrLocale);

declare const __NGTR_SERVER__: string | undefined;
/**
 * The NeuralGTR service a build talks to when nothing else is named (NEURALGTR_ACCOUNT_SERVER at build time,
 * scripts/build-cli.mjs): ngtr from npm or Homebrew works as a guest there, or signed in with ngtr login. A build
 * without it (a checkout) uses the web app running next to it.
 */
const DEFAULT_SERVER = typeof __NGTR_SERVER__ === "string" && __NGTR_SERVER__ ? __NGTR_SERVER__ : "http://127.0.0.1:3000";

const help = () => say("ngtrNeuralgtrInYourTerminal", { DEFAULTSERVER: DEFAULT_SERVER });

const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];

type Command = "chat" | "print" | "talk" | "login" | "logout" | "account" | "host" | "acp" | "serve" | "elsewhere-host" | "plugins" | "stats" | "log" | "session" | "mcp" | "models" | "launch" | "reload" | "debug" | "upgrade" | "uninstall";
/** Commands named by the first word; the rest of the words are theirs (`args`). */
const SUBCOMMANDS = new Set<Command>(["login", "logout", "account", "host", "acp", "serve", "elsewhere-host", "plugins", "stats", "log", "session", "mcp", "models", "launch", "reload", "debug", "upgrade", "uninstall"]);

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
  /** --from-chat: start with a chat handed over from a browser or the extension (docs/product/web.md#continue-in-code). */
  fromChat: string | null;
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
  /** `ngtr session share --diffs`: the link shows the changed lines too (lib/agent/session-share.ts). */
  diffs: boolean;
  purge: boolean;
  yes: boolean;
  check: boolean;
  /** `ngtr log`: the first message shown, and whether to keep following. */
  from: number;
  follow: boolean;
  /** Usage caps (docs/product/code.md#usage-limits); 0 is no cap. */
  limits: UsageLimits;
  /** Permission rules from --allow / --deny, as the user layer (docs/product/code.md#permission-rules). */
  rules: string[];
  attention: AttentionSettings;
  /** `ngtr launch`: what comes after `--` (the tool's own arguments), --dry-run, --list, --forget. */
  passthrough: string[];
  /** --model on the command line, not NGTR_MODEL (a server's model id, which a local tool can't use). */
  modelGiven: boolean;
  /** `ngtr serve`: where it listens (cli/serve-command.ts), and --new-key. */
  serve: ServeFlags;
  newKey: boolean;
  dryRun: boolean;
  list: boolean;
  forget: boolean;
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
    fromChat: null,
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
    diffs: false,
    purge: false,
    yes: false,
    check: false,
    from: 0,
    follow: false,
    limits: { turnTokens: 0, sessionTokens: 0, sessionCost: 0 },
    rules: [],
    attention: { ...DEFAULT_ATTENTION },
    passthrough: [],
    modelGiven: false,
    serve: { port: "", address: "", allowNetwork: false, publicUrl: "" },
    newKey: false,
    dryRun: false,
    list: false,
    forget: false,
  };
  const rest: string[] = [];
  const value = (i: number, flag: string) => argv[i + 1] ?? fail(say("needsAValue", { flag }));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // After a subcommand's command words (`ngtr mcp add x npx -y server`), everything is theirs.
    if (rest[0] === "mcp" && rest[1] === "add" && rest.length >= 3 && a !== "--env" && a !== "--header") {
      rest.push(a);
      continue;
    }
    // `ngtr launch <tool> -- <its own arguments>`: everything after `--` is the tool's.
    if (a === "--" && rest[0] === "launch") {
      o.passthrough = argv.slice(i + 1);
      break;
    }
    if (a === "-h" || a === "--help") {
      process.stdout.write(`${help()}\n`);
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
      if (v !== "auto" && v !== "on" && v !== "off") fail(say("searchIsAutoOnOr"));
      o.search = v;
    } else if (a === "--key") o.key = value(i++, a);
    else if (a === "--name") o.name = value(i++, a);
    else if (a === "--models") o.modelIds = value(i++, a).split(",").map((m) => m.trim()).filter(Boolean);
    else if (a === "--standalone") o.standalone = true;
    else if (a === "--env-keys") o.envKeys = true;
    else if (a === "--model") {
      o.model = value(i++, a);
      o.modelGiven = true;
    }
    else if (a === "--agent") o.agent = value(i++, a);
    else if (a === "--file") o.files.push(value(i++, a));
    else if (a === "--session") o.session = value(i++, a);
    else if (a === "--from-chat") o.fromChat = value(i++, a);
    else if (a === "--archived") o.archived = true;
    else if (a === "--mode") {
      const m = value(i++, a) as Mode;
      if (!MODES.includes(m)) fail(say("modeIsOneOf", { value: MODES.join(", ") }));
      o.mode = m;
    } else if (a === "--no-input") o.input = false;
    else if (a === "--sandbox") {
      if (!sandboxAvailable()) fail(say("sandboxNeedsMacosLinuxWith"));
      o.sandbox = true;
    }
    else if (a === "-c" || a === "--continue") o.resume = true;
    else if (a === "--dir") o.dir = value(i++, a);
    else if (a === "--max-turn-tokens" || a === "--max-session-tokens" || a === "--max-cost") {
      const n = Number(value(i++, a));
      if (!Number.isFinite(n) || n < 0) fail(say("needsANumber0Is", { a }));
      o.limits = { ...o.limits, [a === "--max-turn-tokens" ? "turnTokens" : a === "--max-session-tokens" ? "sessionTokens" : "sessionCost"]: n };
    }
    else if (a === "--allow" || a === "--deny") {
      const text = value(i++, a);
      const target = cleanTarget(text);
      if (!target) fail(say("isnTARuleA", { a, text }));
      o.rules.push(`${a.slice(2)} ${target}`);
    }
    else if (a === "--plain") o.plain = true;
    else if (a === "--no-plugins") o.plugins = false;
    else if (a === "--no-bell") o.attention.sound = false;
    else if (a === "--no-notify") o.attention.notify = false;
    else if (a === "--output-format") {
      const f = value(i++, a) as OutputFormat;
      if (!FORMATS.includes(f)) fail(say("outputFormatIsOneOf", { value: FORMATS.join(", ") }));
      o.format = f;
    } else if (a === "--all") o.all = true;
    else if (a === "--json") o.json = true;
    else if (a === "--out") o.out = value(i++, a);
    else if (a === "--strip") o.strip = true;
    else if (a === "--diffs") o.diffs = true;
    else if (a === "--env") o.env.push(value(i++, a));
    else if (a === "--header") o.headers.push(value(i++, a));
    else if (a === "--pid") {
      const v = value(i++, a);
      if (!/^\d+$/.test(v)) fail(say("pidTakesAProcessId"));
      o.pid = Number(v);
    } else if (a === "--seconds") {
      const v = Number(value(i++, a));
      if (!Number.isInteger(v) || v < 1 || v * 1000 > MAX_PROFILE_MS) fail(say("secondsTakesAWholeNumber", { value: MAX_PROFILE_MS / 1000 }));
      o.seconds = v;
    } else if (a === "--with-titles") o.withTitles = true;
    else if (a === "--purge") o.purge = true;
    else if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--check") o.check = true;
    else if (a === "--port") o.serve.port = value(i++, a);
    else if (a === "--host") o.serve.address = value(i++, a);
    else if (a === "--allow-network") o.serve.allowNetwork = true;
    else if (a === "--public-url") o.serve.publicUrl = value(i++, a);
    else if (a === "--new-key") o.newKey = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--list") o.list = true;
    else if (a === "--forget") o.forget = true;
    else if (a === "--from") {
      const v = value(i++, a);
      if (!/^-?\d+$/.test(v)) fail(say("fromTakesAMessageNumber"));
      o.from = Number(v);
    } else if (a === "-f" || a === "--follow") o.follow = true;
    else if (a === "-" && rest[0] === "session") rest.push(a);
    else if (a.startsWith("-")) fail(say("unknownOptionSeeNgtrHelp", { a }));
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
  if (o.command === "chat") o.task = rest.join(" ");
  else if (o.command === "stats" && o.args.length) fail(say("unknownNgtrStatsUseNgtr", { value: o.args.join(" ") }));
  else if (o.command === "log") {
    if (o.args.length > 1) fail(say("ngtrLogTakesOneSession"));
    o.task = o.args[0] ?? "";
    if (o.format === "json") fail(say("ngtrLogPrintsTextOr"));
  }
  if (o.format !== "text" && o.command !== "print" && o.command !== "log") fail(say("outputFormatGoesWithP"));
  if (o.search !== "auto" && o.command !== "talk") fail(say("searchGoesWithNgtrChat"));
  if ((o.key || o.name || o.modelIds.length) && !(o.command === "models" && o.args[0] === "add")) fail(say("keyNameAndModelsGo"));
  if ((o.from || o.follow) && o.command !== "log") fail(say("fromAndFollowGoWith"));
  if ((o.dryRun || o.list || o.forget) && o.command !== "launch") fail(say("dryRunListForgetGoWithLaunch"));
  if (o.command === "launch" && o.args.length > 1) fail(say("ngtrLaunchUsage"));
  if (o.all && o.command !== "stats" && o.command !== "session") fail(say("allGoesWithNgtrStats"));
  if (o.json && o.command !== "session" && o.command !== "models" && o.command !== "mcp") fail(say("jsonGoesWithNgtrSession"));
  if ((o.files.length || (o.archived && o.command !== "session") || o.session || o.agent) && o.command !== "print" && o.command !== "chat") fail(say("fileSessionArchivedAndAgent"));
  const { port, address, allowNetwork, publicUrl } = o.serve;
  if ((port || address || allowNetwork || publicUrl || o.newKey) && o.command !== "serve") fail(say("serveFlagsGoWithServe"));
  if (o.strip && !(o.command === "session" && o.args[0] === "export")) fail(say("stripGoesWithNgtrSession"));
  if (o.diffs && !(o.command === "session" && o.args[0] === "share")) fail(say("diffsGoesWithNgtrSessionShare"));
  if (o.session && o.resume) fail(say("sessionAndContinueBothPick"));
  if (o.fromChat && o.command !== "print" && o.command !== "chat") fail(say("fromChatGoesWith"));
  if (o.fromChat && (o.session || o.resume)) fail(say("fromChatStartsANew"));
  if (o.standalone && o.envKeys) fail(say("envKeysGoesWithA"));
  // Without a terminal on stdin there is no one to ask.
  if (o.command !== "chat" || !process.stdin.isTTY) o.input = o.input && o.command === "chat" && !!process.stdin.isTTY;
  try {
    const u = new URL(o.server);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
  } catch {
    fail(say("serverMustBeAnHttp", { server: o.server }));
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

/** What a turn in `project` with `model` runs with. */
function runContext(project: LocalProject, model: string, models: ModelInfo[], sandbox: boolean): RunContext {
  const info = models.find((m) => m.id === model);
  return {
    project: asCodeProject(project),
    model,
    modelInfo: info,
    describer: imageDescriber(models, model),
    contextTokens: info?.context_length ?? 32_768,
    sandbox,
    platform: process.platform,
    media: mediaKinds(models),
    // The NeuralGTR project this folder is linked to in the desktop app: its instructions and memories.
    workspace: desktopWorkspace(desktopDataDir(), project.root),
  };
}

async function main(): Promise<void> {
  // A cloud sandbox's tools-only worker (docs/product/cloud-coding.md#the-worker): its own flags, and none of ngtr's
  // account, settings or models.
  if (process.argv[2] === "cloud-worker") {
    await useLanguage("auto");
    process.exit(await cloudWorker(process.argv.slice(3)));
  }
  // What a connection over SSH or into WSL runs on this computer (cli/elsewhere-host.ts): it only passes messages on.
  if (process.argv[2] === BRIDGE) return elsewhereBridge(process.argv[1]);
  // The language, loaded before anything prints (docs/product/i18n.md#choosing-the-language).
  const { argv, ...asked } = takeLanguage(process.argv.slice(2));
  const language = asked.given ? parseLanguage(asked.value) : null;
  await useLanguage(loadPrefs().language, language);
  if (asked.given && !language) fail(languageError());
  const started = Date.now();
  // On Windows the command sandbox is ngtr-sandbox.exe beside this script (docs/product/code.md#the-sandbox-on-windows).
  const here = path.dirname(process.argv[1] ?? ".");
  useSandboxHelper([path.join(here, "ngtr-sandbox.exe"), path.join(here, "..", "bin", "ngtr-sandbox.exe")].find((f) => existsSync(f)) ?? path.join(here, "ngtr-sandbox.exe"));
  // In a checkout (and the Flatpak and app builds that carry one), ripgrep is where the app keeps it; an npm install uses
  // the computer's own, or the built-in search (docs/product/code.md#search).
  const rg = path.join(here, "..", "bin", process.platform === "win32" ? "rg.exe" : "rg");
  if (existsSync(rg)) useRipgrep(rg);
  // Local models without the desktop app (cli/local-models.ts), with options of their own.
  if (argv[0] === "models" && LOCAL_SUBCOMMANDS.has(argv[1] ?? "")) return localModelsCommand(argv.slice(1));
  // ngtr on another computer, or in a WSL distribution on this one (cli/elsewhere.ts); what follows is its own.
  if (argv[0] === "ssh" || argv[0] === "wsl") {
    process.exitCode = await elsewhereCommand(argv[0], argv.slice(1), realpathSync(process.argv[1]), VERSION.replace(/^v/, ""), confirmLine).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
    return;
  }
  const o = parseArgs(argv);
  // Corporate networks: ~/.neuralgtr/network.json and NEURALGTR_* variables (docs/operations/corporate-networks.md).
  try {
    applyNetwork(loadNetworkSettings());
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  // Commands that never touch the folder's files (chats, the account, saved models) run anywhere, the home folder too;
  // the rest are the agent's and keep to a project folder.
  const anywhere = ["acp", "serve", "elsewhere-host", "talk", "login", "logout", "account", "models", "launch"].includes(o.command) || (o.command === "mcp" && (o.args[0] === "serve" || o.args[0] === "connectors"));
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

  if (o.command === "serve") {
    const code = serveSubcommand(dir, o.args, (t) => void process.stdout.write(t));
    if (code !== null) return void (process.exitCode = code);
  }

  // Signed in (ngtr login): that service, unless --server or NGTR_SERVER names another.
  const account = readAccount(dir);
  if (account && !o.serverGiven) o.server = account.server;
  if (o.command === "login") {
    if (o.args.length) fail(say("ngtrLoginTakesNoArguments"));
    const server = serviceOrigin(o.server) ?? fail(say("isnTANeuralgtrService", { server: o.server }));
    try {
      const a = await login(dir, server, openInBrowser);
      process.stdout.write(say("signedInToAsNgtr", { server: a.server, email: a.email }));
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
    return;
  }
  if (o.command === "logout") {
    const a = await logout(dir);
    process.stdout.write(a ? say("signedOutOf2", { server: a.server }) : say("ngtrIsnTSignedIn"));
    return;
  }
  if (o.command === "account") {
    process.stdout.write(account ? say("signedInToAs", { server: account.server, email: account.email }) : say("notSignedInNgtrUses", { server: o.server }));
    return;
  }

  if (o.command === "plugins") {
    process.exitCode = await pluginsCommand(dir, project.root, o.args, confirmLine);
    return;
  }
  // Another coding tool on this computer's local models (cli/launch.ts); it runs in the folder ngtr was started in.
  if (o.command === "launch") {
    process.exitCode = await launchCommand({ tool: o.args[0] ?? "", model: o.modelGiven ? o.model : null, extra: o.passthrough, dryRun: o.dryRun, list: o.list, forget: o.forget }, dir, readSecret);
    return;
  }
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
    if (o.args.length) fail(say("ngtrReloadTakesNoArguments"));
    const asked = sendControl(where.run, "reload");
    process.stdout.write(asked.length ? say("askedRunningNgtrToReload", { askedCount: asked.length, value: asked.map((r) => `${r.project} (${r.pid})`).join(", ") }) : say("noNgtrIsRunning"));
    return;
  }
  if (o.command === "debug") return debugCommand(o, where, project.root);
  // `ngtr mcp serve` needs ngtr's models and search, set up below; the other mcp subcommands only edit files.
  if (o.command === "mcp" && o.args[0] !== "serve") return mcpCommand(o, dir, project.root);

  // Other computers' local models (Local Anywhere, cli/computers.ts): kept in ngtr's folder, reached over the relay.
  keepComputersIn(dir, o.server);
  // Models added with `ngtr models add` (account.ts): kept in ngtr's folder, sent with every request.
  if (o.command === "models" && o.args.length) return modelsCommand(o, dir);
  // ...and this computer's local models (the desktop app's or ngtr models serve's), when ngtr has their key.
  const thisComputer = localApiConnection(dir, process.env);
  const saved = [...providerConnections(readProviders(dir)), ...(thisComputer ? [thisComputer] : [])];
  // The keys in the environment (env-keys.ts): what --standalone runs on, or what --env-keys sends to the server.
  const envConns = o.standalone || o.envKeys ? envConnections(process.env) : [];
  const envSearch = o.standalone || o.envKeys ? envSearchBackend(process.env) : null;
  const local = o.standalone ? standalone([...saved, ...envConns], envSearch) : null;
  if (local && !envConns.length && !saved.length) fail(say("standaloneNeedsAProviderKey"));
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
  const route = async (input: RequestInfo | URL, init?: RequestInit) => {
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
    if (!server?.ok) return ownList.length ? Response.json({ data: ownList }) : (server ?? Response.json({ error: say("couldnTReach", { origin }) }, { status: 502 }));
    const list = (await server.json()) as { data?: unknown[] };
    return Response.json({ ...list, data: [...(list.data ?? []), ...ownList] });
  };
  // Requests for another computer's model never come here: lib/chat/model-fetch.ts sends them to it. Its models join
  // the list, also when the server can't be reached.
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!(typeof input === "string" && input.split("?")[0] === "/api/models")) return route(input, init);
    const away = anywhereModels(await keptComputers());
    if (!away.length) return route(input, init);
    const res = await route(input, init).catch(() => null);
    if (!res?.ok) return Response.json({ data: away });
    const list = (await res.json()) as { data?: unknown[] };
    return Response.json({ ...list, data: [...(list.data ?? []), ...away] });
  };
  const serverName = local ? say("yourProvidersStandalone") : origin;

  if (o.command === "mcp") {
    if (o.args.length > 1) fail(say("ngtrMcpServeTakesNothing"));
    return serveMcp(VERSION.replace(/^v/, ""));
  }

  if (o.command === "talk") {
    const models = await fetchModels().catch((e: unknown) => fail(local ? say("couldnTListYourProviders", { value: e instanceof Error ? e.message : String(e) }) : say("couldnTReachPassServer", { origin, value: e instanceof Error ? e.message : String(e) })));
    const picked = o.model ? pickModel(models, o.model) : null;
    if (picked && "error" in picked) return fail(picked.error);
    const model = picked ? picked.model : local ? models[0]?.id : chooseModel(models, "", true);
    if (!model) return fail(models.length ? say("onlyOffersModelsFromYour2", { serverName }) : say("offersNoModels2", { serverName }));
    const resume = o.resume ? lastChat(dir) : null;
    if (o.resume && !resume) return fail(say("thereSNoChatTo"));
    // Piped input is one question, after the message if there is one (`git diff | ngtr chat "review this"`): the reply,
    // then exit.
    const piped = !process.stdin.isTTY ? (await new Response(Readable.toWeb(process.stdin) as ReadableStream).text()).trim() : "";
    const first = [o.task, piped].filter(Boolean).join("\n\n");
    const once = o.args[0] === "once" || !process.stdin.isTTY;
    if (once && !first) return fail(say("ngtrChatPNeedsA"));
    process.exitCode = await runChat({ dir, root: process.cwd(), models, model, search: o.search, first, once, resume, out: process.stdout, err: process.stderr });
    return;
  }

  const rules: Record<string, string[]> = {};
  // Who is asked about a plugin that isn't on yet: the full-screen interface's card, a line on stderr in the plain
  // one, nobody with -p, --no-input or host (only plugins turned on before run there).
  let askPlugin: AskPlugin | null = null;
  /** A question with several answers, while the full-screen interface runs (a browser asking through the account). */
  let askPick: ((title: string, text: string, choices: string[]) => Promise<number | null>) | null = null;
  // Other yes/no questions (a project's MCP servers): the interface's card, a line on stderr, or nobody.
  let askConfirm: ((title: string, text: string) => Promise<boolean>) | null = null;
  // Every desktop call for this folder, MCP servers included (cli/projects.ts).
  const folder = folderCalls(project, {
    stateDir: dir,
    sandbox: o.sandbox,
    plugins: o.plugins,
    askPlugin: () => askPlugin,
    askMcp: () => (askConfirm ? (q) => askConfirm!(say("mcpServers"), q) : null),
  });
  // An editor (ngtr acp) opens the folders it works in, and ngtr serve the ones it was given; everything else has the one.
  const acpMcp = new Map<string, Record<string, McpServer>>();
  const serveAsk: ServeAsk = { plugin: null, confirm: null };
  const several = { stateDir: dir, sandbox: o.sandbox, plugins: o.plugins };
  const editorFolders = o.command === "acp" ? openFolders({ ...several, askPlugin: () => null, askMcp: () => null, extraMcp: (id) => acpMcp.get(id) ?? {} }) : null;
  // Projects this computer has for another one, over SSH or in WSL (cli/elsewhere-host.ts). Nobody is there to ask.
  const elsewhereFolders = o.command === BACKGROUND_HOST ? openFolders({ ...several, askPlugin: () => null, askMcp: () => null }) : null;
  const servedFolders = o.command === "serve" ? openFolders({ ...several, askPlugin: () => serveAsk.plugin, askMcp: () => serveAsk.confirm }) : null;
  const call = (editorFolders ?? servedFolders ?? elsewhereFolders ?? folder).call;
  process.once("exit", () => {
    folder.close();
    editorFolders?.close();
    servedFolders?.close();
    elsewhereFolders?.close();
  });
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
    store: fileStore(path.join(dir, "sessions"), { log: process.env.NEURALGTR_SESSION_LOG === "1", unread: (u) => unreadLines(u).forEach((line) => logTo(path.join(dir, "ngtr.log"))("warn", line)) }),
    // The user's own browser, through the extension: ngtr takes the first free port after the desktop app's.
    userBrowser: browserLink({ dir, ports: LINK_PORTS.slice(1), name: "ngtr", client: "ngtr" }),
  });

  /** The account's service, when signed in to the one ngtr uses: sharing goes there. */
  const service: AccountService | null = bearer ? { origin, call: toServer } : null;
  // Signed in to the account, the sessions show in its browsers and on the phone (docs/product/sync.md#code-sessions).
  const synced =
    bearer && !local && (o.command === "chat" || o.command === "print") && loadPrefs().syncSessions
      ? syncSessions({
          host,
          computer: ngtrComputer(dir),
          projectName: (id) => (id === project.id ? project.name : path.basename(id.replace(/^local:/, ""))),
          put: (body) => toServer("/api/code-sessions", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }),
        })
      : null;
  // Phones and browsers paired with ngtr follow and answer its sessions while it runs (docs/product/remote.md#from-ngtr),
  // through the relay on its server. With its sessions in the account and the full-screen interface to ask in, it is
  // also listed there, so a browser of the account can Continue on … one of them.
  const fullScreen = o.command === "chat" && !o.plain && o.input && process.stdout.isTTY && process.env.TERM !== "dumb";
  const viaAccount = synced && fullScreen && loadPrefs().connectThroughAccount;
  let onPhonePaired: (name: string) => void = (name) => void process.stderr.write(`\n${pairedText(name)}\n`);
  const phones =
    o.command === "chat" && !local
      ? ngtrPhones({
          dir,
          host,
          relay: origin,
          project: { addedAt: 0, ...project },
          sandbox: !!o.sandbox,
          call,
          models: () => fetchModels(),
          onPaired: (p) => onPhonePaired(p.name),
          ...(viaAccount
            ? {
                account: {
                  computer: ngtrComputer(dir),
                  call: toServer,
                  ask: async (name: string, code: string) => {
                    if (!askPick) return null;
                    const i = await askPick(say("browserAsksTitle"), say("browserAsks", { name, code }), [say("browserFull"), say("browserSteer"), say("browserWatch"), say("browserDeny")]);
                    return i === null ? null : (["full", "steer", "watch"] as const)[i] ?? null;
                  },
                },
              }
            : {}),
        })
      : null;
  process.once("exit", () => phones?.stop());
  /** The last copy before ngtr exits, waited for at most 3 seconds. */
  const lastCopy = () => Promise.race([Promise.all([synced?.flush(), phones?.unlist()]), new Promise<void>((r) => setTimeout(r, 3000).unref())]);

  if (o.command === "log") {
    await host.load();
    const mine = Object.values(host.snapshot().sessions);
    const target = o.task ? mine.find((s) => s.id === o.task || s.id.startsWith(o.task)) : mine.filter((s) => s.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!target) return fail(o.task ? say("noSessionNgtrStatsAll", { task: o.task }) : say("noSessionsInYet", { name: project.name }));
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
    process.stdout.write(statsText(Object.values(host.snapshot().sessions).filter((s) => o.all || s.projectId === project.id), o.all ? say("everyFolder") : project.name, prices));
    return;
  }

  if (o.command === "session") return sessionCommand(o, host, project, service);

  if (o.command === "models") {
    const list = await fetchModels().catch((e: unknown) => fail(say("couldnTListModelsFrom", { serverName, value: e instanceof Error ? e.message : String(e) })));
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

  if (elsewhereFolders) {
    await elsewhereHost({ dir, run: runDir(process.argv[1]), host, folders: elsewhereFolders, sandbox: o.sandbox, models: () => fetchModels(), setup: [accountPath(dir), providersPath(dir)] });
    setTimeout(() => process.exit(0), 800);
    return;
  }

  if (servedFolders) {
    try {
      for (const f of o.args.length ? o.args : [o.dir]) servedFolders.open(path.resolve(f));
      await runServe({ dir, host, folders: servedFolders, ask: serveAsk, flags: o.serve, fresh: o.newKey, sandbox: o.sandbox, web: origin, version: VERSION.replace(/^v/, ""), models: () => fetchModels() });
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
    setTimeout(() => process.exit(0), 800);
    return;
  }

  if (editorFolders) {
    // stdout is the protocol's: anything else that prints goes to stderr, where editors keep an agent's log.
    for (const level of ["log", "info", "debug"] as const) console[level] = (...parts: unknown[]) => console.error(...parts);
    process.stdout.on("error", () => process.exit(0));
    const picked = o.model;
    await serveAcp(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>), {
      host,
      folders: editorFolders,
      version: VERSION.replace(/^v/, ""),
      models: () => fetchModels(),
      defaultModel: (list) => {
        const named = picked ? pickModel(list, picked) : null;
        return (named && !("error" in named) ? named.model : null) ?? (local ? list[0]?.id : chooseModel(list, "", true, "code")) ?? null;
      },
      context: (p, model, list) => runContext(p, model, list, o.sandbox),
      mode: o.mode,
      mcp: acpMcp,
    });
    // The host saves a beat after a change (host.ts); then nothing keeps the process alive.
    setTimeout(() => process.exit(0), 800);
    return;
  }

  let models: ModelInfo[];
  try {
    models = await fetchModels();
  } catch (e) {
    return fail(local ? say("couldnTListYourProviders", { value: e instanceof Error ? e.message : String(e) }) : say("couldnTReachStartThe", { origin, value: e instanceof Error ? e.message : String(e) }));
  }
  // --agent: one of the project's (or your) custom agents, checked before anything runs (docs/product/code.md#custom-agents).
  const agent = o.agent ? pickAgent((await call<AgentFile[]>("code:agents").catch(() => [])) ?? [], o.agent) : null;
  if (agent && "error" in agent) fail(agent.error);
  // --model takes the id as listed or a provider's own model name, with an optional #variant (pickModel). Without one,
  // the same default as the app's Code (lib/models/model-choice.ts), which never picks a research model or one of your
  // own providers' for you. With --standalone every model is your own, so the first is taken.
  const picked = o.model ? pickModel(models, o.model) : null;
  if (picked && "error" in picked) return fail(picked.error);
  const variant = picked?.variant;
  const model = picked ? picked.model : local ? models[0]?.id : chooseModel(models, "", true, "code");
  if (!model)
    return fail(
      local ? say("yourProvidersListNoModels") : models.length ? say("onlyOffersModelsFromYour", { origin }) : say("offersNoModels", { origin }),
    );
  const ctx = runContext(project, model, models, o.sandbox);

  await host.load();
  let view = host.snapshot();
  const last = o.session
    ? (findSession(Object.values(view.sessions), o.session) ?? fail(say("noSessionNgtrSessionList", { session: o.session })))
    : o.resume
      ? Object.values(view.sessions).filter((s) => s.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt)[0]
      : undefined;
  const session: CodeSession = last ?? { id: newId(), projectId: project.id, title: "New session", createdAt: Date.now(), updatedAt: Date.now(), items: [], todos: [], mode: o.mode, model, ...(variant ? { variant } : {}), ...(agent ? { agent: agent.agent } : {}), ...(o.archived ? { archived: true } : {}) };
  if (last && o.archived && !last.archived) await host.handle({ type: "session.set", id: last.id, set: { archived: true } });
  // The session keeps the plain id and the variant on its own, as the app's variant menu sets it.
  if (last && variant && last.variant !== variant) await host.handle({ type: "session.set", id: last.id, set: { variant } });
  if (last && agent && last.agent !== agent.agent) await host.handle({ type: "session.set", id: last.id, set: { agent: agent.agent } });
  // --file: attached to the first message, as `@path` mentions are to each one.
  const files = await Promise.all(o.files.map((f) => fileAttachment(resolvePath(process.cwd(), f), path.basename(f)))).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
  // --from-chat: the chat a browser or the extension handed over (POST /api/handoffs), taken once with this account's
  // session; its text is the first message (before a task typed on the command line) and its files go with it.
  if (o.fromChat) {
    const code = normalizeHandoffCode(o.fromChat) ?? fail(say("fromChatCodeLooksLike"));
    if (!bearer) fail(say("fromChatNeedsLogin"));
    const res = await toServer(`/api/handoffs?code=${code}`).catch((e: unknown) => fail(say("couldnTReach", { origin }) + ` (${e instanceof Error ? e.message : String(e)})`));
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) fail(data?.error || `HTTP ${res.status}`);
    const handed = cleanHandoff(data) ?? fail(say("fromChatNotAChat"));
    o.task = [handed.text, o.task].filter(Boolean).join("\n\n");
    files.push(...handed.attachments);
    if (o.command === "chat") process.stderr.write(say("fromChatContinuing", { title: handed.title || say("newSession") }));
  }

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
  if (fullScreen) {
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
      setPickAsker: (a) => (askPick = a),
      onReload: (f) => reloaders.add(f),
      attention: o.attention,
      phone: (args) => phoneCommand(phones, args),
      share: (id, args) => shareCommand(service, host.snapshot().sessions[id], args),
      onPhonePaired: (f) => (onPhonePaired = f),
    });
    // The last save is 600 ms behind (host.ts); then nothing keeps the process alive.
    await lastCopy();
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
      process.stderr.write(say("pluginFrom", { name: q.name, scope: q.scope, summary: q.summary.replace(/\n/g, "\n  "), dir: q.dir }));
      const a = (await rl.question(say("turnItOnYEs"))).trim().toLowerCase();
      return a === "y" || a === "yes";
    };
  const before = new Set((last?.items ?? []).map((it) => it.id));
  const printer = json ? jsonPrinter(before, emit) : itemPrinter(o.command === "print", before);
  let asking = false;
  /** The question last put to the user: it is still in the view until the host has the answer. */
  let put: string | null = null;

  host.subscribe((ev) => {
    view = applyEvent(view, ev);
    const s = view.sessions[session.id];
    if (!s) return;
    printer(s.items);
    askPending();
  });

  function askPending() {
    const pending = view.running[session.id]?.pending;
    if (!pending) put = null;
    if (!pending || asking || put === questionOf(pending)) return;
    asking = true;
    put = questionOf(pending);
    const tool = waitingCall(view.sessions[session.id]?.items ?? [], pending);
    void answer(tool).then(async (approval) => {
      asking = false;
      await host.handle({ type: "session.answer", id: session.id, ask: pending.ask, approval });
      // Answered elsewhere meanwhile: the question that waits by now came while this one was still open here.
      askPending();
    });
  }

  // After subscribing, so the view gets the new session's event.
  if (!last) await host.handle({ type: "session.create", session });
  else if (last.mode !== o.mode) await host.handle({ type: "session.set", id: last.id, set: { mode: o.mode } });

  async function answer(tool: Extract<AgentItem, { kind: "tool" }> | undefined): Promise<Approval> {
    // The whole of it, never cut.
    const what = tool ? `${tool.name} ${wouldRun(tool) ?? wholeTarget(tool)}` : say("aToolCall");
    if (tool && rl) {
      for (const l of wouldChange(tool)) process.stderr.write(`${l.kind ? `${l.kind} ` : ""}${l.text}\n`);
      if (tool.name === "task") process.stderr.write(`${visible(String(tool.args.prompt ?? ""))}\n`);
      if (tool.notice) process.stderr.write(`${visible(tool.notice)}\n`);
    }
    if (!rl) {
      process.stderr.write(say("deniedNoOneToAsk", { what }));
      return "deny";
    }
    // The plain interface echoes what is typed, so a secret is never asked for here.
    if (tool?.name === "request_secret") {
      process.stderr.write(say("secretNeedsScreen", { name: String(tool.args.name ?? "") }));
      return "deny";
    }
    const keeps = tool && alwaysKeeps(tool.name, tool.args, tool.onceOnly);
    const guard = yesGuard();
    guard.shown(tool);
    for (;;) {
      const a = (await rl.question(keeps ? say("allowYEsALways", { what }) : say("allowYEsNO", { what }))).trim().toLowerCase();
      const approval = a === "y" || a === "yes" ? "once" : keeps && (a === "a" || a === "always") ? "always" : "deny";
      // Typed before this question could be read: it is asked again.
      if (guard.takes(approval)) return approval;
    }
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
      if (s?.items.at(-1)?.kind === "plan" && o.mode === "plan") out.write(say("thePlanIsReadyRun"));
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
    if (!o.task.trim()) fail(say("pNeedsATask"));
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
        ...(error?.kind === "error" ? { error: error.text } : !sent ? { error: say("theTurnFailedSeeStderr") } : {}),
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
    folder.close();
    process.exitCode = ok ? 0 : limited ? EXIT_LIMITED : 1;
    await lastCopy();
    synced?.stop();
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
      process.stderr.write(s.error ? `${s.error}\n` : say("enterThisCodeInThe", { code: s.pairing?.code ?? "" }));
      continue;
    }
    if (/^\/share(\s|$)/.test(text.trim())) {
      const lines = await shareCommand(service, host.snapshot().sessions[session.id], text.trim().slice(6));
      process.stderr.write(`${lines.map((l) => l.map((seg) => seg.text).join("")).join("\n")}\n`);
      continue;
    }
    if (/^\/phone(\s|$)/.test(text.trim())) {
      const lines = await phoneCommand(phones, text.trim().slice(6));
      process.stderr.write(`${lines.map((l) => l.map((seg) => seg.text).join("")).join("\n")}\n`);
      continue;
    }
    // `!command`: run in the project; its output goes with the next message (docs/product/code.md#ngtr).
    if (text.trim().startsWith("!")) {
      const command = text.trim().slice(1).trim();
      const r = command
        ? await call<{ output: string; exitCode?: number }>("code:tool", { project: project.id, name: "run_command", args: { command } }).catch((e: unknown) => ({ output: say("error", { value: e instanceof Error ? e.message : String(e) }), exitCode: 1 }))
        : null;
      if (r) {
        process.stderr.write(say("thisOutputGoesWithYour", { output: r.output.trimEnd(), code: r.exitCode ? String(r.exitCode) : "none" }));
        pending.push(shellAttachment(command, r.output, r.exitCode));
      } else process.stderr.write(say("commandRunsItInThe"));
      continue;
    }
    if (text.trim()) await turn(text);
  }
  prompt.close();
  folder.close();
  await lastCopy();
  synced?.stop();
}

declare const __NGTR_VERSION__: string | undefined;
const VERSION = typeof __NGTR_VERSION__ === "string" ? __NGTR_VERSION__ : "dev";

/** A yes/no on the terminal, for what can't be undone; no terminal is a no. */
async function confirmLine(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const a = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return a === "y" || a === "yes";
}

/** `ngtr session list|delete|export|import|share|unshare`. */
async function sessionCommand(o: Options, host: ReturnType<typeof createHost>, project: { id: string; name: string }, service: AccountService | null): Promise<void> {
  const [sub, ...args] = o.args;
  await host.load();
  const all = Object.values(host.snapshot().sessions);
  const here = all.filter((s) => o.all || s.projectId === project.id);
  const pick = (id: string | undefined) => {
    if (!id) fail(say("ngtrSessionNeedsASession", { sub }));
    return findSession(all, id) ?? fail(say("noSessionOrMoreThan", { id }));
  };
  switch (sub ?? "list") {
    case "list": {
      if (args.length) fail(say("ngtrSessionListTakesNo"));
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
      process.stdout.write(say("deleted", { value: s.id.slice(0, 10), title: s.title }));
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
            ? say("wroteToWithCommonSecret", { title: s.title, out: o.out })
            : say("wroteToItHoldsThe", { title: s.title, out: o.out }),
        );
      } else process.stdout.write(text);
      return;
    }
    case "share": {
      const s = pick(args[0]);
      if (!service) fail(say("sharingNeedsNgtrLogin"));
      const link = await shareSession(service, s, o.diffs).catch((e: Error) => fail(e.message));
      process.stdout.write(`${link}\n`);
      process.stderr.write(o.diffs ? say("sharedWithDiffs", { title: s.title }) : say("shared", { title: s.title }));
      return;
    }
    case "unshare": {
      const s = pick(args[0]);
      if (!service) fail(say("sharingNeedsNgtrLogin"));
      const ended = await unshareSession(service, s).catch((e: Error) => fail(e.message));
      if (!ended) fail(say("notShared", { title: s.title }));
      process.stdout.write(say("unshared", { title: s.title }));
      return;
    }
    case "import": {
      const file = args[0] ?? fail(say("ngtrSessionImportNeedsA"));
      const text = file === "-" ? readFileSync(0, "utf8") : readFileSync(file, "utf8");
      let sessions;
      try {
        sessions = readSessionFile(text, project.id, Date.now());
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
      // Each gets a new id, as in the app, so importing a file twice gives two sessions.
      await host.handle({ type: "sessions.import", sessions });
      process.stdout.write(say("addedToGoOnWith", { value: sessions.map((x) => `${x.id.slice(0, 10)} (${x.title})`).join(", "), name: project.name }));
      await new Promise((r) => setTimeout(r, 800));
      return;
    }
    default:
      fail(say("unknownNgtrSessionUseList", { sub }));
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
    theme: process.env.NGTR_THEME ?? say("fromTheTerminal"),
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
    if (o.pid !== null && !running.length) fail(say("noNgtrWithProcessId", { pid: o.pid }));
    if (running.length > 1 && o.pid === null) fail(say("ngtrSAreRunningPick", { runningCount: running.length, value: running.map((r) => `${r.pid}: ${r.project}`).join(", ") }));
    return running[0] ?? null;
  };
  const stateOf = async (pid: number) => {
    sendControl(where.run, "state", pid, o.withTitles ? "titles" : "");
    const text = await awaitAnswer(where.run, pid, 10_000);
    return text ? (JSON.parse(text) as ReturnType<typeof hostState>) : null;
  };
  if (sub === "state") {
    const r = pick();
    if (!r) fail(say("noNgtrIsRunningStart2"));
    const state = await stateOf(r.pid);
    if (!state) fail(say("itDidnTAnswerWithin2"));
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    return;
  }
  if (sub === "cpu-profile") {
    const r = pick();
    if (!r) fail(say("noNgtrIsRunningStart"));
    sendControl(where.run, "cpu-profile", r.pid, String(o.seconds * 1000));
    process.stdout.write(say("profilingNgtrForSDo", { pid: r.pid, seconds: o.seconds }));
    const file = await awaitAnswer(where.run, r.pid, o.seconds * 1000 + 20_000);
    if (!file) fail(say("itDidnTAnswer"));
    process.stdout.write(say("wroteOpenItInA", { file }));
    return;
  }
  if (sub === "report") {
    const r = runningList(where.run).filter((x) => o.pid === null || x.pid === o.pid)[0];
    const report = bugReport({ app: "ngtr", facts: config(), host: r ? await stateOf(r.pid) : null, log: tailLog(logFile), withTitles: o.withTitles });
    const out = resolvePath(process.cwd(), o.out ?? `ngtr-bug-report-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`);
    writeFileSync(out, report, { mode: 0o600 });
    process.stdout.write(say("wroteNothingWasSentRead", { out }));
    return;
  }
  if (sub === "heap-dump") {
    const running = runningList(where.run).filter((r) => o.pid === null || r.pid === o.pid);
    if (o.pid !== null && !running.length) fail(say("noNgtrWithProcessId", { pid: o.pid }));
    if (!running.length) {
      const file = v8.writeHeapSnapshot(path.join(where.state, `ngtr-${process.pid}-${Date.now()}.heapsnapshot`));
      process.stdout.write(say("noOtherNgtrIsRunning", { file }));
      return;
    }
    if (running.length > 1 && o.pid === null) fail(say("ngtrSAreRunningPick", { runningCount: running.length, value: running.map((r) => `${r.pid}: ${r.project}`).join(", ") }));
    sendControl(where.run, "heap-dump", running[0].pid);
    const file = await awaitAnswer(where.run, running[0].pid, 60_000);
    if (!file) fail(say("itDidnTAnswerWithin"));
    process.stdout.write(say("wroteItHoldsWhatNgtr", { file }));
    return;
  }
  fail(say("useNgtrDebugConfigPaths"));
}

const summary = (it: Pick<Extract<AgentItem, { kind: "tool" }>, "name" | "args">) => {
  const all = toolTarget(it);
  return all.length > 120 ? `${all.slice(0, 119)}…` : all;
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
        process.stderr.write(`\n  ${mark} ${it.name} ${summary(it)}${why}\n`);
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

/** `ngtr mcp list|connectors|add|remove|auth|logout` (docs/product/code.md#mcp-servers-in-ngtr); `serve` is in main. */
/** `ngtr models add|remove|keys` (account.ts): models of ngtr's own, kept in its folder. */
async function modelsCommand(o: Options, dir: string): Promise<void> {
  const [sub, what, ...more] = o.args;
  if (sub === "keys") {
    if (what) fail(say("ngtrModelsKeysTakesNo"));
    process.stdout.write(providersText(readProviders(dir)));
    return;
  }
  if (sub === "remove") {
    if (!what || more.length) fail(say("ngtrModelsRemoveNameNgtr"));
    process.stdout.write(removeProvider(dir, what) ? say("removed2", { what }) : say("ngtrHasNoModelAdded", { what }));
    return;
  }
  // Another computer's models (docs/product/local-anywhere.md#on-the-other-device).
  if (sub === "connect") {
    if (!what || more.length) fail(say("ngtrModelsConnectLink"));
    try {
      const { offer, site } = readLink(what);
      const c = await joinComputer(offer, null, () => undefined, site);
      process.stdout.write(say("connectedToComputer", { name: c.name, count: c.models.length }));
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
    return;
  }
  if (sub === "computers") {
    if (what) fail(say("ngtrModelsComputersTakesNo"));
    const list = await keptComputers();
    process.stdout.write(list.length ? list.map((c) => say("computerLine", { name: c.name, count: c.models.length, relay: new URL(c.relay ?? o.server).host })).join("") : say("noComputers"));
    return;
  }
  if (sub === "disconnect") {
    if (!what || more.length) fail(say("ngtrModelsDisconnectName"));
    const c = (await keptComputers()).find((x) => x.name === what || x.id === what);
    if (!c) fail(say("noComputerNamed", { what }));
    await forgetComputer(c.id);
    process.stdout.write(say("disconnectedComputer", { name: c.name }));
    return;
  }
  if (sub !== "add") fail(say("unknownNgtrModelsUseNgtr", { value: o.args.join(" ") }));
  if (!what || more.length) fail(say("ngtrModelsAddProviderKey"));
  // A key on the command line stays in the shell's history: without --key it is read from stdin, unseen when typed.
  let key = o.key ?? "";
  if (!key && !/^https?:\/\//i.test(what)) key = await readSecret(say("apiKey", { what }));
  const r = addProvider(dir, what, { key, name: o.name ?? undefined, models: o.modelIds });
  if ("error" in r) fail(r.error);
  process.stdout.write(say("addedItsModelsAreIn", { name: r.name }));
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
  const need = () => name ?? fail(say("ngtrMcpNeedsAServer", { sub }));
  switch (sub) {
    case undefined:
    case "list":
      process.stdout.write(await mcpListText(state, root));
      return;
    case "add": {
      try {
        const s = addUserServer(state, need(), words, o.env, o.headers);
        process.stdout.write(say("addedItsToolsComeWith", { name, target: s.type === "http" ? s.url : [s.command, ...s.args].join(" "), kind: s.type }));
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    case "connectors":
      process.stdout.write(connectorsText());
      return;
    case "remove":
      if (words.length) fail(say("ngtrMcpRemoveTakesOne"));
      process.stdout.write(removeUserServer(state, need()) ? say("removed", { name }) : say("youHaveNoMcpServer", { name }));
      return;
    case "auth":
    case "logout": {
      if (words.length) fail(say("ngtrMcpTakesOneName", { sub }));
      try {
        const url = await remoteServer(state, root, need());
        const auth = mcpAuth(state, openInBrowser);
        if (sub === "logout") {
          await auth.signOut(url);
          process.stdout.write(say("signedOutOf", { name }));
        } else {
          // The server's refusal may say where its sign-in settings are (WWW-Authenticate); ask it once first.
          const probe = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}", signal: AbortSignal.timeout(15_000) }).catch(() => null);
          await probe?.body?.cancel();
          await auth.signIn(url, probe?.status === 401 ? (probe.headers.get("www-authenticate") ?? "") : "");
          process.stdout.write(say("signedInTo", { name }));
        }
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    default:
      fail(say("unknownNgtrMcpUseList", { sub }));
  }
}
