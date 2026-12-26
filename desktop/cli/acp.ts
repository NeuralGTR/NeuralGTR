/**
 * `ngtr acp`: NeuralGTR Code inside an editor, over the Agent Client Protocol (https://agentclientprotocol.com,
 * docs/product/code.md#in-your-editor-ngtr-acp). The editor starts this process and talks JSON-RPC over stdin and
 * stdout; the agent host, its tools, sandbox and approvals are ngtr's own. This file is the protocol's side: it turns
 * the editor's requests into host commands and the host's events into session updates (cli/acp-updates.ts).
 *
 * What an editor can't do here: answer for a secret (typed only where the value is masked), turn on a plugin or a
 * project's MCP servers (ngtr's own terminal question), or reach a folder ngtr doesn't work in.
 */

import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  agent,
  methods,
  PROTOCOL_VERSION,
  RequestError,
  type AgentContext,
  type AvailableCommand,
  type ContentBlock,
  type McpServer as ClientMcpServer,
  type PermissionOption,
  type PromptResponse,
  type SessionConfigOption,
  type SessionModeState,
  type SessionUpdate,
  type Stream,
} from "@agentclientprotocol/sdk";

import type { ModelInfo } from "@/lib/chat/api-client";
import { MODEL_VARIANTS } from "@/lib/agent/agents";
import { builtInSkill, parseCommand, skillMessage, slashCommands, type CustomList } from "@/lib/agent/commands";
import type { AgentHost } from "@/lib/agent/host";
import { newId, type AgentItem } from "@/lib/agent/loop";
import { applyEvent, type CodeSession, type CommandRun, questionOf, type HostView, type RunContext, type RunView } from "@/lib/agent/protocol";
import { alwaysKeeps, commandRule, type Mode } from "@/lib/agent/tools";
import { modelTitle } from "@/lib/models/model-strengths";
import type { Attachment } from "@/types/chat";

import type { LocalProject } from "../src/code/local-calls.js";
import { parseServer, type McpServer } from "../src/code/mcp.js";
import { imageDataUrl, MAX_IMAGE_BYTES } from "../src/code/media-files.js";
import { translator } from "../src/i18n.js";

import { sessionUpdates, toolCall, type ToolItem, type Updates } from "./acp-updates.js";
import { fileAttachment, mentionAttachments } from "./attach.js";
import { ngtrLocale } from "./language.js";
import type { Folders } from "./projects.js";
import { modeHelp, modeLabel } from "./tui.js";

const say = translator("ngtr.acp", ngtrLocale);

const MODES: readonly Mode[] = ["ask", "auto-edit", "full-auto", "plan"];
/** The app commands that make sense in an editor; the others need NeuralGTR's own window or terminal. */
const APP_COMMANDS = new Set(["plan", "goal", "ask", "auto-edit", "full-auto", "compact"]);
const PICTURES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const PAGE = 50;
const MAX_TEXT = 100_000;

export interface AcpOptions {
  host: AgentHost;
  folders: Folders;
  version: string;
  models: () => Promise<ModelInfo[]>;
  /** The model a new session starts with; null when there is none to use. */
  defaultModel: (models: ModelInfo[]) => string | null;
  context: (project: LocalProject, model: string, models: ModelInfo[]) => RunContext;
  mode: Mode;
  /** The servers an editor passed, by folder: `openFolders` reads it (cli/projects.ts). */
  mcp: Map<string, Record<string, McpServer>>;
}

type Waiting = NonNullable<RunView["pending"]>;

/** A session an editor has open. */
interface Open {
  id: string;
  project: LocalProject;
  updates: Updates;
  /** Made here and not sent to the host yet: a session with no message leaves nothing behind. */
  draft: CodeSession | null;
  /** The prompt being answered. */
  turn: { cancelled: boolean } | null;
  /** The approval the editor is being asked about, so it is asked once. */
  asking: string | null;
  mcp: Record<string, McpServer>;
  told: string;
}

const invalid = (message: string) => new RequestError(-32602, message);
const missing = (id: string) => new RequestError(-32002, say("noSession", { id: id.slice(0, 60) }));

/** The tool call with this id, a subagent's included. */
function findCall(items: readonly AgentItem[], id: string): ToolItem | null {
  for (const it of items) {
    if (it.kind !== "tool") continue;
    if (it.id === id) return it;
    const inside = it.sub && findCall(it.sub, id);
    if (inside) return inside;
  }
  return null;
}

/**
 * What an editor may answer for a call. "Always" says what it covers, and isn't offered where the host keeps no such
 * answer (a command that chains others, a subagent).
 */
export function permissionOptions(it: ToolItem, mode: Mode): PermissionOption[] {
  const keeps = alwaysKeeps(it.name, it.args, it.onceOnly);
  const always =
    keeps === "command"
      ? say("alwaysCommand", { rule: commandRule(String(it.args.command ?? "")) ?? "" })
      : keeps === "tool"
        ? say("alwaysTool", { tool: it.name.split("__").slice(1).join(" ") })
        : keeps === "edits" && mode === "ask"
          ? say("alwaysEdits")
          : null;
  return [
    { optionId: "once", name: say("allowOnce"), kind: "allow_once" },
    ...(always ? [{ optionId: "always", name: always, kind: "allow_always" as const }] : []),
    { optionId: "deny", name: say("deny"), kind: "reject_once" },
  ];
}

/** The MCP servers an editor passed, checked as ngtr checks its own, under names a tool's name can hold. */
export function clientServers(list: readonly ClientMcpServer[]): Record<string, McpServer> {
  if (list.length > 20) throw invalid(say("tooManyServers"));
  const out: Record<string, McpServer> = {};
  for (const s of list) {
    if ("type" in s && s.type === "sse") throw invalid(say("noSse", { name: s.name.slice(0, 60) }));
    const base = s.name.replace(/[^\w-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").replace(/__+/g, "_").slice(0, 40) || "server";
    let name = base;
    for (let n = 2; Object.hasOwn(out, name); n++) name = `${base}-${n}`;
    const pairs = (v: readonly { name: string; value: string }[]) => Object.fromEntries(v.map((x) => [x.name, x.value]));
    try {
      out[name] = "url" in s ? parseServer(name, { url: s.url, headers: pairs(s.headers) }) : parseServer(name, { command: s.command, args: s.args, env: pairs(s.env) });
    } catch (e) {
      throw invalid(e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}

/** A `file://` link's path and the lines it names (`#L10`, `#L10:20`, `#L10-L20`); null for any other address. */
export function fileLink(uri: string): { file: string; lines?: { from: number; to: number } } | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== "file:") return null;
  const m = /^#L(\d+)(?:[:-]L?(\d+))?$/.exec(url.hash);
  url.hash = "";
  url.search = "";
  try {
    const file = fileURLToPath(url);
    const from = m ? Math.max(1, Number(m[1])) : 0;
    return { file, ...(from ? { lines: { from, to: Math.max(from, Number(m![2] ?? m![1])) } } : {}) };
  } catch {
    // Another computer's file (file://server/share) isn't here to read.
    return null;
  }
}

/** A prompt's blocks as a message and what goes with it. */
export async function promptContent(blocks: readonly ContentBlock[], root: string): Promise<{ text: string; attachments: Attachment[] }> {
  let text = "";
  const attachments: Attachment[] = [];
  const shown = (file: string) => {
    const rel = path.relative(root, file);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : file;
  };
  const textFile = (name: string, body: string): Attachment => ({ id: newId(), name, size: Buffer.byteLength(body), kind: "text", text: body.slice(0, MAX_TEXT), truncated: body.length > MAX_TEXT });
  const picture = async (data: string, mime: string, name: string) => {
    if (!PICTURES.has(mime)) throw invalid(say("pictureType", { type: mime.slice(0, 60) }));
    if (data.length > (MAX_IMAGE_BYTES / 3) * 4 + 4) throw invalid(say("pictureSize", { size: MAX_IMAGE_BYTES / 1024 / 1024 }));
    const bytes = Buffer.from(data, "base64");
    const dataUrl = await imageDataUrl(bytes, mime, name).catch((e: Error) => {
      throw invalid(e.message);
    });
    attachments.push({ id: newId(), name, size: bytes.length, kind: "image", text: "", truncated: false, dataUrl });
  };
  let pictures = 0;
  for (const b of blocks) {
    if (b.type === "text") text += b.text;
    else if (b.type === "image") await picture(b.data, b.mimeType, `image-${++pictures}`);
    else if (b.type === "resource_link") {
      const link = fileLink(b.uri);
      if (!link) {
        text += b.uri;
        continue;
      }
      const name = `${shown(link.file)}${link.lines ? `#L${link.lines.from}-${link.lines.to}` : ""}`;
      text += name;
      // A folder, or a file that can't go along, stays a name in the message: the agent's own tools can look at it.
      const file = await fileAttachment(link.file, name, link.lines).catch(() => null);
      if (file && !attachments.some((a) => a.name === name)) attachments.push(file);
    } else if (b.type === "resource") {
      const link = fileLink(b.resource.uri);
      const name = link ? `${shown(link.file)}${link.lines ? `#L${link.lines.from}-${link.lines.to}` : ""}` : b.resource.uri.slice(0, 200);
      text += name;
      if ("text" in b.resource) attachments.push(textFile(name, b.resource.text));
      else if (b.resource.mimeType && PICTURES.has(b.resource.mimeType)) await picture(b.resource.blob, b.resource.mimeType, name);
      else throw invalid(say("binaryFile", { name }));
    } else throw invalid(say("noAudio"));
  }
  return { text: text.trim(), attachments };
}

/** The file a write would replace, for the diff in the question; nothing for one that is big or not text. */
function currentText(file: string): string | null {
  try {
    if (statSync(file).size > 1024 * 1024) return null;
    const buf = readFileSync(file);
    return buf.includes(0) ? null : buf.toString("utf8");
  } catch {
    return null;
  }
}

/** Serves the protocol on `stream` until the editor goes away; resolves once its turns are stopped. */
export async function serveAcp(stream: Stream, o: AcpOptions): Promise<void> {
  const { host, folders } = o;
  await host.load();
  let view: HostView = host.snapshot();
  let models: ModelInfo[] = [];
  const open = new Map<string, Open>();

  const get = (id: string): Open => {
    const s = open.get(id);
    if (!s) throw missing(id);
    return s;
  };
  const current = (s: Open): CodeSession => {
    const now = s.draft ?? view.sessions[s.id];
    if (!now) throw missing(s.id);
    return now;
  };
  const folder = (cwd: string): LocalProject => {
    try {
      return folders.open(cwd);
    } catch (e) {
      throw invalid(e instanceof Error ? e.message : String(e));
    }
  };
  const loadModels = async () => {
    try {
      models = await o.models();
    } catch (e) {
      throw new RequestError(-32603, say("noModels", { error: e instanceof Error ? e.message : String(e) }));
    }
  };
  const modelOf = (s: CodeSession): string => {
    const id = s.model && models.some((m) => m.id === s.model) ? s.model : o.defaultModel(models);
    if (!id) throw new RequestError(-32603, say("noModel"));
    return id;
  };

  const modes = (s: CodeSession): SessionModeState => ({ currentModeId: s.mode, availableModes: MODES.map((m) => ({ id: m, name: modeLabel(m), description: modeHelp(m) })) });
  const options = (s: CodeSession): SessionConfigOption[] => [
    { type: "select", id: "mode", name: say("optionMode"), category: "mode", currentValue: s.mode, options: MODES.map((m) => ({ value: m, name: modeLabel(m), description: modeHelp(m) })) },
    { type: "select", id: "model", name: say("optionModel"), category: "model", currentValue: modelOf(s), options: models.map((m) => ({ value: m.id, name: modelTitle(m), ...(m.provider ? { description: m.provider.label } : {}) })) },
    {
      type: "select",
      id: "variant",
      name: say("optionVariant"),
      category: "thought_level",
      currentValue: s.variant ?? "default",
      options: ["default", ...Object.keys(MODEL_VARIANTS)].map((v) => ({ value: v, name: say("variant", { id: v }) })),
    },
  ];
  const settingsKey = (s: CodeSession) => JSON.stringify([s.mode, s.model, s.variant ?? ""]);

  const set = async (s: Open, change: { mode?: Mode; model?: string; variant?: string }) => {
    if (s.draft) s.draft = { ...s.draft, ...change, ...(change.variant === undefined ? {} : { variant: change.variant || undefined }) };
    else await host.handle({ type: "session.set", id: s.id, set: change });
  };

  const shareMcp = (project: string) => o.mcp.set(project, Object.assign({}, ...[...open.values()].filter((s) => s.project.id === project).map((s) => s.mcp)) as Record<string, McpServer>);

  const app = agent({ name: "neuralgtr" });
  /** Set once connected: updates and questions go through it. */
  let client: AgentContext | null = null;
  const tell = (id: string, updates: readonly SessionUpdate[]) => Promise.all(updates.map((update) => client?.notify(methods.client.session.update, { sessionId: id, update }))).catch(() => undefined);

  /** Mode, model or variant changed (by the editor, a command, an approved plan or "always"): both ways of showing it. */
  const tellSettings = (s: Open) => {
    const now = current(s);
    const key = settingsKey(now);
    if (key === s.told) return;
    s.told = key;
    void tell(s.id, [
      { sessionUpdate: "current_mode_update", currentModeId: now.mode },
      { sessionUpdate: "config_option_update", configOptions: options(now) },
    ]);
  };

  /** Puts a waiting call to the editor. Only a plain yes is a yes: anything else, a broken reply included, denies it. */
  const ask = async (s: Open, { toolId, ask }: Waiting) => {
    const question = questionOf({ toolId, ask });
    const call = findCall(current(s).items, toolId);
    let approval: "once" | "always" | "deny" = "deny";
    if (call && call.name !== "request_secret" && client) {
      s.updates.show(call.id);
      await tell(s.id, s.updates.next(current(s)));
      const offered = permissionOptions(call, current(s).mode);
      const r = await client.request(methods.client.session.requestPermission, { sessionId: s.id, toolCall: toolCall(s.project.root, call, currentText), options: offered }).catch(() => null);
      const chosen = r?.outcome?.outcome === "selected" ? r.outcome.optionId : null;
      if (offered.some((x) => x.optionId === chosen)) approval = chosen as typeof approval;
    }
    // The turn may have been stopped, or gone on to another call, while the editor was asked.
    const now = view.running[s.id]?.pending;
    if (questionOf(now) === question && !s.turn?.cancelled) await host.handle({ type: "session.answer", id: s.id, ask, approval });
    if (s.asking === question) s.asking = null;
  };

  const unsubscribe = host.subscribe((ev) => {
    view = applyEvent(view, ev);
    if (!("id" in ev) && ev.type !== "session.put") return;
    const s = open.get(ev.type === "session.put" ? ev.session.id : ev.id);
    if (!s || !view.sessions[s.id]) return;
    const run = view.running[s.id];
    if (run && s.turn?.cancelled) void host.handle({ type: "session.stop", id: s.id });
    void tell(s.id, s.updates.next(view.sessions[s.id]));
    tellSettings(s);
    if (run?.pending && s.asking !== questionOf(run.pending)) {
      s.asking = questionOf(run.pending);
      void ask(s, run.pending);
    }
  });

  const say_ = (s: Open, text: string) => tell(s.id, [{ sessionUpdate: "agent_message_chunk", messageId: newId(), content: { type: "text", text } }]);

  const custom = (project: LocalProject) => folders.call<CustomList>("code:custom", { project: project.id }).catch((): CustomList => ({ skills: [], commands: [] }));
  const commands = async (s: Open) => {
    const list = slashCommands(await custom(s.project)).filter((c) => c.kind !== "app" || APP_COMMANDS.has(c.name));
    const availableCommands: AvailableCommand[] = list.map((c) => ({ name: c.name, description: c.description, ...(c.hint ? { input: { hint: c.hint } } : {}) }));
    if (open.get(s.id) === s) await tell(s.id, [{ sessionUpdate: "available_commands_update", availableCommands }]);
  };

  /** Opens a session for the editor; its commands follow once it has the id. */
  const attach = (id: string, project: LocalProject, mcp: Record<string, McpServer>, draft: CodeSession | null): Open => {
    const s: Open = { id, project, draft, mcp, turn: null, asking: null, told: "", updates: sessionUpdates(project.root, () => models.find((m) => m.id === (view.sessions[id]?.model ?? ""))?.context_length ?? 32_768, currentText) };
    open.set(id, s);
    shareMcp(project.id);
    s.told = settingsKey(current(s));
    setTimeout(() => void commands(s), 0);
    return s;
  };
  const reopen = async (id: string, cwd: string, servers: readonly ClientMcpServer[]) => {
    const project = folder(cwd);
    const saved = view.sessions[id];
    // A session belongs to its folder: opened from another one, its tools would work in the wrong place.
    if (!saved || saved.projectId !== project.id || saved.cloud) throw missing(id);
    if (view.running[id]) throw invalid(say("busy"));
    const mcp = clientServers(servers);
    await loadModels();
    modelOf(saved);
    return attach(id, project, mcp, null);
  };
  const detach = async (s: Open) => {
    if (s.turn) s.turn.cancelled = true;
    await host.handle({ type: "session.stop", id: s.id });
    open.delete(s.id);
    shareMcp(s.project.id);
  };

  /** One host turn, from its start to its end. */
  const run = async (s: Open, start: (ctx: RunContext) => Promise<unknown>) => {
    const now = current(s);
    if (s.draft) {
      const draft = s.draft;
      s.draft = null;
      await host.handle({ type: "session.create", session: { ...draft, model: modelOf(draft) } });
    }
    if (s.turn?.cancelled) return;
    await start(o.context(s.project, modelOf(now), models));
  };

  const prompt = async (s: Open, blocks: readonly ContentBlock[]): Promise<PromptResponse> => {
    const turn = s.turn!;
    const { text, attachments } = await promptContent(blocks, s.project.root);
    if (!text && !attachments.length) throw invalid(say("emptyPrompt"));
    const from = current(s).items.length;
    const send = async (message: string, extra: { command?: string; goal?: boolean; run?: CommandRun } = {}) => {
      const mentioned = await mentionAttachments(message, s.project.root, attachments.map((a) => a.name)).catch(() => ({ attachments: [] as Attachment[], errors: [] as string[] }));
      const all = [...attachments, ...mentioned.attachments.filter((m) => !attachments.some((a) => a.name === m.name))];
      await run(s, (ctx) => host.handle({ type: "session.send", id: s.id, text: message, ctx, ...(all.length ? { attachments: all } : {}), ...extra }));
    };

    const list = text.startsWith("/") ? await custom(s.project) : null;
    const action = list ? parseCommand(text, list) : null;
    switch (action?.kind) {
      case undefined:
        await send(text);
        break;
      case "send":
        if (action.mode) await set(s, { mode: action.mode });
        await send(action.text);
        break;
      case "mode":
        await set(s, { mode: action.mode });
        tellSettings(s);
        await say_(s, `${modeLabel(action.mode)}: ${modeHelp(action.mode)}`);
        break;
      case "goal":
        if (action.objective) await send(action.objective, { goal: true, command: text });
        else await say_(s, say("goalNeedsText"));
        break;
      case "compact": {
        let folded: unknown = false;
        if (!s.draft) await run(s, async (ctx) => (folded = await host.handle({ type: "session.compact", id: s.id, ctx })));
        if (!turn.cancelled) await say_(s, folded ? say("compacted") : say("nothingToCompact"));
        break;
      }
      case "skill": {
        const built = builtInSkill(action.name, list);
        const body = built ? built.body : (await folders.call<{ output: string }>("code:tool", { project: s.project.id, name: "skill", args: { name: action.name } })).output;
        await send(skillMessage(action.name, body, action.args), { command: text });
        break;
      }
      case "custom": {
        // A project command's !`…` blocks need the desktop app's native question: local-calls.ts refuses them.
        const { prompt: filled, ...rest } = await folders.call<{ prompt: string } & CommandRun>("code:command-run", { project: s.project.id, name: action.name, args: action.args });
        await send(filled, { command: text, run: rest });
        break;
      }
      default:
        await say_(s, say("onlyInApp", { command: text.split(/\s/)[0] }));
    }

    // A proposed plan is the editor's to approve; carrying it out is part of the same answer.
    for (;;) {
      if (turn.cancelled || s.draft) break;
      const plan = current(s).items.at(-1);
      if (plan?.kind !== "plan" || plan.status !== "proposed" || !client) break;
      await tell(s.id, s.updates.next(current(s)));
      const after = current(s).workMode && current(s).workMode !== "plan" ? current(s).workMode! : "ask";
      const r = await client
        .request(methods.client.session.requestPermission, {
          sessionId: s.id,
          toolCall: { toolCallId: `plan-${plan.id}`, title: say("planTitle"), kind: "switch_mode", status: "pending", content: [{ type: "content", content: { type: "text", text: plan.plan } }] },
          options: [
            { optionId: "approve", name: say("planApprove", { mode: modeLabel(after) }), kind: "allow_once" },
            { optionId: "keep", name: say("planKeep"), kind: "reject_once" },
          ],
        })
        .catch(() => null);
      if (turn.cancelled || r?.outcome?.outcome !== "selected" || r.outcome.optionId !== "approve") break;
      await run(s, (ctx) => host.handle({ type: "session.approve-plan", id: s.id, ctx }));
    }

    if (!s.draft && view.sessions[s.id]) {
      const now = current(s);
      const error = turn.cancelled ? null : s.updates.takeError(now);
      await tell(s.id, s.updates.next(now));
      if (error) throw new RequestError(-32603, error);
      if (!turn.cancelled && now.items.slice(from).some((it) => it.kind === "user" && it.auto === "step-limit")) return { stopReason: "max_turn_requests" };
    }
    return { stopReason: turn.cancelled ? "cancelled" : "end_turn" };
  };

  const cancel = (s: Open) => {
    if (!s.turn) return;
    s.turn.cancelled = true;
    void host.handle({ type: "session.stop", id: s.id });
  };

  app
    .onRequest(methods.agent.initialize, () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentInfo: { name: "neuralgtr", title: "NeuralGTR Code", version: o.version },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true, embeddedContext: true },
        mcpCapabilities: { http: true },
        sessionCapabilities: { list: {}, resume: {}, close: {}, delete: {} },
      },
      authMethods: [],
    }))
    .onRequest(methods.agent.session.new, async ({ params }) => {
      const project = folder(params.cwd);
      const mcp = clientServers(params.mcpServers);
      await loadModels();
      const now = Date.now();
      // The host names a session after its first message while it is called this.
      const blank: CodeSession = { id: newId(), projectId: project.id, title: "New session", createdAt: now, updatedAt: now, items: [], todos: [], mode: o.mode };
      const draft = { ...blank, model: modelOf(blank) };
      attach(draft.id, project, mcp, draft);
      return { sessionId: draft.id, modes: modes(draft), configOptions: options(draft) };
    })
    .onRequest(methods.agent.session.load, async ({ params }) => {
      const s = await reopen(params.sessionId, params.cwd, params.mcpServers);
      await tell(s.id, s.updates.replay(current(s)));
      return { modes: modes(current(s)), configOptions: options(current(s)) };
    })
    .onRequest(methods.agent.session.resume, async ({ params }) => {
      const s = await reopen(params.sessionId, params.cwd, params.mcpServers ?? []);
      s.updates.skip(current(s));
      return { modes: modes(current(s)), configOptions: options(current(s)) };
    })
    .onRequest(methods.agent.session.list, ({ params }) => {
      const at = params.cursor ? Number(params.cursor) : 0;
      if (!Number.isInteger(at) || at < 0) throw invalid(say("badCursor"));
      const cwd = params.cwd ? `local:${path.resolve(params.cwd)}` : null;
      const all = Object.values(view.sessions)
        .filter((s) => s.projectId.startsWith("local:/") || /^local:[A-Za-z]:\\/.test(s.projectId))
        .filter((s) => !s.archived && !s.cloud && (!cwd || s.projectId === cwd))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      return {
        sessions: all.slice(at, at + PAGE).map((s) => ({ sessionId: s.id, cwd: s.projectId.slice("local:".length), title: s.title, updatedAt: new Date(s.updatedAt).toISOString() })),
        ...(all.length > at + PAGE ? { nextCursor: String(at + PAGE) } : {}),
      };
    })
    .onRequest(methods.agent.session.close, async ({ params }) => {
      const s = open.get(params.sessionId);
      if (s) await detach(s);
      return {};
    })
    .onRequest(methods.agent.session.delete, async ({ params }) => {
      const s = open.get(params.sessionId);
      if (s) await detach(s);
      if (view.sessions[params.sessionId]) await host.handle({ type: "session.delete", id: params.sessionId });
      return {};
    })
    .onRequest(methods.agent.session.setMode, async ({ params }) => {
      const s = get(params.sessionId);
      const mode = MODES.find((m) => m === params.modeId);
      if (!mode) throw invalid(say("badOption", { value: params.modeId.slice(0, 60) }));
      await set(s, { mode });
      tellSettings(s);
      return {};
    })
    .onRequest(methods.agent.session.setConfigOption, async ({ params }) => {
      const s = get(params.sessionId);
      const option = options(current(s)).find((x) => x.id === params.configId);
      const value = String(params.value);
      if (option?.type !== "select" || !option.options.some((x) => "value" in x && x.value === value)) throw invalid(say("badOption", { value: `${params.configId}: ${value}`.slice(0, 80) }));
      await set(s, params.configId === "mode" ? { mode: value as Mode } : params.configId === "model" ? { model: value } : { variant: value === "default" ? "" : value });
      tellSettings(s);
      return { configOptions: options(current(s)) };
    })
    .onRequest(methods.agent.session.prompt, async ({ params, signal }) => {
      const s = get(params.sessionId);
      if (s.turn || view.running[s.id]) throw invalid(say("busy"));
      s.turn = { cancelled: false };
      const stop = () => cancel(s);
      signal.addEventListener("abort", stop);
      try {
        return await prompt(s, params.prompt);
      } catch (e) {
        // A turn the user stopped ends as cancelled, whatever it was doing when it stopped.
        if (s.turn.cancelled) return { stopReason: "cancelled" };
        throw e instanceof RequestError ? e : new RequestError(-32603, e instanceof Error ? e.message : String(e));
      } finally {
        signal.removeEventListener("abort", stop);
        s.turn = null;
      }
    })
    .onNotification(methods.agent.session.cancel, ({ params }) => {
      const s = open.get(params.sessionId);
      if (s) cancel(s);
    });

  const connection = app.connect(stream);
  client = connection.client;
  await connection.closed.catch(() => undefined);
  // The editor is gone: nobody is left to answer or to stop these turns.
  client = null;
  await Promise.all([...open.values()].map(detach));
  unsubscribe();
}
